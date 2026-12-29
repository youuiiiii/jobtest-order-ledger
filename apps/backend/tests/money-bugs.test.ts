import { buildApp } from "../src/app";
import { prisma } from "../src/db/prisma";
import {
  calculateFees,
  dailySettlement,
  recordOrder,
  recordPayment,
  refundPayment,
  verifyLedgerBalance
} from "../src/modules/orders/order.service";
import { splitAmount } from "../src/modules/orders/money";
import { countCharges } from "../src/modules/payments/stripe.mock";

jest.setTimeout(30000);

// One test for each bug listed in the README, plus the cases around them.

const run = Date.now();
let day = 0;

const nextDay = () =>
  new Date(Date.UTC(3000, 0, 1 + (run % 200000) + (day += 1)))
    .toISOString()
    .slice(0, 10);

async function paidOrder(
  name: string,
  amount: string,
  settlementDate?: string
) {
  const orderId = `${name}_${run}`;

  await recordOrder({
    orderId,
    amount,
    customerId: "cust",
    paymentMethod: "card",
    idempotencyKey: `${orderId}:create`
  });
  await recordPayment({
    orderId,
    amount,
    stripeChargeId: `ch_${orderId}`,
    idempotencyKey: `${orderId}:pay`
  });
  await calculateFees({ orderId, idempotencyKey: `${orderId}:fee` });

  if (settlementDate) {
    await prisma.order.update({
      where: { id: orderId },
      data: { createdAt: new Date(`${settlementDate}T09:00:00.000Z`) }
    });
  }

  return orderId;
}

const statusOf = async (id: string) =>
  (await prisma.order.findUniqueOrThrow({ where: { id } })).status;

const app = buildApp();

beforeAll(() => app.ready());
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

test("an order paid after its day was settled still gets paid out", async () => {
  const settlementDate = nextDay();
  const early = await paidOrder("early", "100.0000", settlementDate);
  const first = await dailySettlement({
    settlementDate,
    idempotencyKey: `${early}:settle`
  });

  const late = await paidOrder("late", "50.0000", settlementDate);
  const second = await dailySettlement({
    settlementDate,
    idempotencyKey: `${late}:settle`
  });

  expect(await statusOf(late)).toBe("SETTLED");
  expect(second.batch).toBe(first.batch + 1);
  expect(second.amount.toString()).toBe("48.5");
});

test("settling a day again with nothing new changes nothing", async () => {
  const settlementDate = nextDay();
  const orderId = await paidOrder("once", "10.0000", settlementDate);
  const first = await dailySettlement({
    settlementDate,
    idempotencyKey: `${orderId}:settle_a`
  });
  const again = await dailySettlement({
    settlementDate,
    idempotencyKey: `${orderId}:settle_b`
  });

  expect(again.id).toBe(first.id);
});

test("fee and payout always add up to the order amount", () => {
  for (let units = 1; units <= 20000; units += 1) {
    const { amount, fee, payout } = splitAmount((units / 10000).toFixed(4));

    if (!fee.plus(payout).equals(amount)) {
      throw new Error(`${amount} was split into ${fee} and ${payout}`);
    }
  }
});

test("no money is left over after a tiny order is settled or refunded", async () => {
  const settlementDate = nextDay();
  const settled = await paidOrder("tiny_settled", "0.0150", settlementDate);
  const refunded = await paidOrder("tiny_refunded", "0.0150");

  await dailySettlement({
    settlementDate,
    idempotencyKey: `${settled}:settle`
  });
  await refundPayment({
    orderId: refunded,
    idempotencyKey: `${refunded}:refund`
  });

  for (const orderId of [settled, refunded]) {
    expect(await verifyLedgerBalance(orderId)).toMatchObject({
      balanced: true,
      heldAmount: "0.0000"
    });
  }
});

test("the ledger check notices a payout that is off by 0.0001", async () => {
  const settlementDate = nextDay();
  const orderId = await paidOrder("tampered", "20.0000", settlementDate);
  await dailySettlement({
    settlementDate,
    idempotencyKey: `${orderId}:settle`
  });

  const extra = { orderId, debit: null, credit: null };
  await prisma.ledgerEntry.createMany({
    data: [
      { ...extra, account: "seller_payout", debit: "0.0001" },
      { ...extra, account: "payment_received", credit: "0.0001" }
    ]
  });

  expect(await verifyLedgerBalance(orderId)).toMatchObject({
    balanced: false,
    balance: "0.0000",
    heldAmount: "-0.0001"
  });
});

describe("paying", () => {
  const pay = (orderId: string, idempotencyKey: string) =>
    app.inject({
      method: "POST",
      url: `/orders/${orderId}/pay`,
      payload: { amount: "30.0000", idempotencyKey }
    });

  const newOrder = async (name: string) => {
    const orderId = `${name}_${run}`;
    await recordOrder({
      orderId,
      amount: "30.0000",
      customerId: "cust",
      paymentMethod: "card",
      idempotencyKey: `${orderId}:create`
    });
    return orderId;
  };

  test("a retry with the same key charges the customer once", async () => {
    const orderId = await newOrder("retry");
    const first = await pay(orderId, `${orderId}:pay`);
    const second = await pay(orderId, `${orderId}:pay`);

    expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
    expect(second.json().event.id).toBe(first.json().event.id);
    expect(countCharges(orderId)).toBe(1);
  });

  test("five clicks at the same moment charge the customer once", async () => {
    const orderId = await newOrder("clicks");
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => pay(orderId, `${orderId}:pay`))
    );

    expect(responses.some((response) => response.statusCode === 200)).toBe(
      true
    );
    expect(countCharges(orderId)).toBe(1);
    expect(await statusOf(orderId)).toBe("PAID");
  });

  test("a key from another order is refused", async () => {
    const first = await newOrder("key_owner");
    const second = await newOrder("key_thief");
    await pay(first, `${first}:pay`);

    expect((await pay(second, `${first}:pay`)).statusCode).toBe(409);
    expect(await statusOf(second)).toBe("CREATED");
  });
});

test.each([["0"], ["-5"], ["1.00001"], ["abc"], ["1e5"]])(
  "refuses the amount %s",
  async (amount) => {
    const response = await app.inject({
      method: "POST",
      url: "/orders",
      payload: {
        orderId: `bad_${amount}_${run}`,
        amount,
        customerId: "cust",
        paymentMethod: "card",
        idempotencyKey: `bad_${amount}_${run}`
      }
    });

    expect(response.statusCode).toBe(400);
  }
);
