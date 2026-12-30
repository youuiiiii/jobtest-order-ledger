import { buildApp } from "../src/app";
import { prisma } from "../src/db/prisma";
import {
  dailySettlement,
  payOrder,
  recordPaymentProcessing,
  refundPayment,
  verifyLedgerBalance
} from "../src/modules/orders/order.service";
import { splitAmount } from "../src/modules/orders/money";
import * as processor from "../src/modules/payments/stripe.mock";
import {
  chargesOf,
  deliveredOrder,
  emptyDatabase,
  newOrder,
  paidOrder,
  statusOf
} from "./helpers";

jest.setTimeout(60000);

// One test for each bug listed in the README, plus the cases around them.

const app = buildApp();
const post = (url: string, payload: Record<string, string>) =>
  app.inject({ method: "POST", url, payload });

beforeAll(() => app.ready());
beforeEach(emptyDatabase);
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

describe("settling", () => {
  const morning = "2026-03-10T09:00:00.000Z";
  const settle = (settlementDate: string, idempotencyKey: string) =>
    dailySettlement({ settlementDate, idempotencyKey });

  test("a late order from an earlier day is paid out by the next day's run", async () => {
    await deliveredOrder("early", { createdAt: morning });
    await settle("2026-03-10", "settle_10");

    await deliveredOrder("late", { amount: "50.0000", createdAt: morning });
    const next = await settle("2026-03-11", "settle_11");

    expect(await statusOf("late")).toBe("SETTLED");
    expect(next.amount.toString()).toBe("48.5");
  });

  test("the same day can be settled again in a new batch", async () => {
    await deliveredOrder("early", { createdAt: morning });
    const first = await settle("2026-03-10", "settle_a");
    await deliveredOrder("late", { createdAt: morning });
    const second = await settle("2026-03-10", "settle_b");

    expect([first.batch, second.batch]).toEqual([1, 2]);
  });

  test("settling a day again with nothing new changes nothing", async () => {
    await deliveredOrder("once", { createdAt: morning });
    const first = await settle("2026-03-10", "settle_a");
    const again = await settle("2026-03-10", "settle_b");

    expect(again.id).toBe(first.id);
  });

  test("an order that is not delivered can still be shipped or refunded", async () => {
    await paidOrder("not_shipped", { createdAt: morning });
    await paidOrder("not_wanted", { createdAt: morning });

    const response = await post("/settle", {
      settlementDate: "2026-03-10",
      idempotencyKey: "settle"
    });

    expect(response.json().waiting).toEqual({ FEE_CALCULATED: 2 });

    const shipped = await post("/orders/not_shipped/ship", {
      idempotencyKey: "ship"
    });
    const refunded = await post("/orders/not_wanted/refund", {
      idempotencyKey: "refund"
    });

    expect([shipped.statusCode, refunded.statusCode]).toEqual([200, 200]);
  });

  test("a settle key that an order already used still pays the new orders", async () => {
    await deliveredOrder("first", { createdAt: morning });
    await settle("2026-03-10", "settle_a");
    await deliveredOrder("second", { createdAt: morning });
    await settle("2026-03-10", "second:pay");

    expect(await statusOf("second")).toBe("SETTLED");
  });

  test("a day with 4,000 orders is settled in one go", async () => {
    const ids = Array.from({ length: 4000 }, (_, index) => `busy_${index}`);

    await prisma.order.createMany({
      data: ids.map((id) => ({
        id,
        amount: "10.0000",
        customerId: "cust",
        paymentMethod: "card",
        status: "DELIVERED" as const,
        version: 1,
        createdAt: new Date(morning)
      }))
    });

    const settlement = await settle("2026-03-10", "settle");

    expect(settlement.amount.toString()).toBe("38800");
    expect(await prisma.order.count({ where: { status: "SETTLED" } })).toBe(4000);
  });
});

describe("rounding", () => {
  test("fee and payout always add up to the order amount", () => {
    for (let units = 1; units <= 20000; units += 1) {
      const { amount, fee, payout } = splitAmount((units / 10000).toFixed(4));

      if (!fee.plus(payout).equals(amount)) {
        throw new Error(`${amount} was split into ${fee} and ${payout}`);
      }
    }
  });

  test("no money is left over after a tiny order is settled or refunded", async () => {
    const amount = "0.0150";
    await deliveredOrder("settled", { amount });
    await paidOrder("refunded", { amount });

    await dailySettlement({
      settlementDate: new Date().toISOString().slice(0, 10),
      idempotencyKey: "settle"
    });
    await refundPayment({ orderId: "refunded", idempotencyKey: "refund" });

    for (const orderId of ["settled", "refunded"]) {
      expect(await verifyLedgerBalance(orderId)).toMatchObject({
        balanced: true,
        heldAmount: "0.0000"
      });
    }
  });

  test("the ledger check notices a payout that is off by 0.0001", async () => {
    const orderId = await deliveredOrder("tampered", { amount: "20.0000" });
    await dailySettlement({
      settlementDate: new Date().toISOString().slice(0, 10),
      idempotencyKey: "settle"
    });

    await prisma.ledgerEntry.createMany({
      data: [
        { orderId, account: "seller_payout", debit: "0.0001" },
        { orderId, account: "payment_received", credit: "0.0001" }
      ]
    });

    expect(await verifyLedgerBalance(orderId)).toMatchObject({
      balanced: false,
      balance: "0.0000",
      heldAmount: "-0.0001"
    });
  });
});

describe("paying", () => {
  const pay = (orderId: string, idempotencyKey: string, amount = "100.0000") =>
    post(`/orders/${orderId}/pay`, { amount, idempotencyKey });

  test("a retry with the same key charges the customer once", async () => {
    await newOrder("retry");
    const first = await pay("retry", "key");
    const second = await pay("retry", "key");

    expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
    expect(second.json().event.id).toBe(first.json().event.id);
    expect(await chargesOf("retry")).toBe(1);
  });

  test("five requests with one key at the same moment all get the first result", async () => {
    await newOrder("clicks");
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => pay("clicks", "key"))
    );

    expect(responses.map((response) => response.statusCode)).toEqual(
      Array(5).fill(200)
    );
    expect(
      new Set(responses.map((response) => response.json().event.id)).size
    ).toBe(1);
    expect(await chargesOf("clicks")).toBe(1);
  });

  test("two devices that both reach the processor charge the customer once", async () => {
    await newOrder("devices");
    const { processPayment } = processor;
    let arrived = 0;
    let open: () => void;
    const bothArrived = new Promise<void>((resolve) => (open = resolve));

    // Hold the first charge until the second device is also past the checks.
    jest.spyOn(processor, "processPayment").mockImplementation(async (input) => {
      arrived += 1;
      if (arrived === 2) open();
      await bothArrived;
      return processPayment(input);
    });

    const phone = pay("devices", "phone");
    while (arrived === 0) await new Promise((next) => setTimeout(next, 5));
    const responses = await Promise.all([phone, pay("devices", "laptop")]);

    expect(responses.map((response) => response.statusCode).sort()).toEqual([
      200, 409
    ]);
    expect(await chargesOf("devices")).toBe(1);
  });

  test("a new click after a crash between charging and saving charges once", async () => {
    await newOrder("crash");
    await recordPaymentProcessing({
      orderId: "crash",
      amount: "100.0000",
      idempotencyKey: "first:processing"
    });
    await processor.processPayment({
      orderId: "crash",
      amount: "100.0000",
      customerId: "cust",
      idempotencyKey: "pay:crash"
    });

    expect((await pay("crash", "second")).statusCode).toBe(200);
    expect(await chargesOf("crash")).toBe(1);
  });

  test("a declined order gives back its opening entry", async () => {
    await newOrder("declined", { customerId: "cust_declined" });

    // The second request is a retry. It must not reverse the entry again.
    for (const key of ["key", "key"]) {
      expect((await pay("declined", key)).statusCode).toBe(402);
    }

    const ledger = await prisma.ledgerEntry.groupBy({
      by: ["account"],
      where: { orderId: "declined" },
      _sum: { debit: true, credit: true },
      orderBy: { account: "asc" }
    });

    expect(
      ledger.map(({ account, _sum }) => [
        account,
        _sum.debit?.toString(),
        _sum.credit?.toString()
      ])
    ).toEqual([
      ["order_balance", "100", "100"],
      ["order_pending", "100", "100"]
    ]);
  });

  test("a key from another order is refused", async () => {
    await newOrder("key_owner");
    await newOrder("key_thief");
    await pay("key_owner", "key");

    expect((await pay("key_thief", "key")).statusCode).toBe(409);
    expect(await statusOf("key_thief")).toBe("CREATED");
  });

  test("the same key with another amount is refused", async () => {
    await newOrder("changed");
    await pay("changed", "key");

    expect((await pay("changed", "key", "999")).statusCode).toBe(409);
    expect((await pay("changed", "key", "100")).statusCode).toBe(200);
  });
});

test("creating an order again with the same key and another amount is refused", async () => {
  const order = {
    orderId: "typo",
    amount: "100",
    customerId: "cust",
    paymentMethod: "card",
    idempotencyKey: "key"
  };

  const responses = [
    await post("/orders", order),
    await post("/orders", { ...order, amount: "100.0000" }),
    await post("/orders", { ...order, amount: "150" })
  ];

  expect(responses.map((response) => response.statusCode)).toEqual([
    201, 201, 409
  ]);
});

describe("refunding", () => {
  const refund = (orderId: string, idempotencyKey: string) =>
    post(`/orders/${orderId}/refund`, { idempotencyKey });
  const refundsOf = (orderId: string) =>
    prisma.processorRecord.findMany({ where: { orderId, kind: "refund" } });

  test("the processor sends the full amount back once", async () => {
    await paidOrder("unwanted");
    const responses = await Promise.all([
      refund("unwanted", "key"),
      refund("unwanted", "key")
    ]);
    const refunds = await refundsOf("unwanted");

    expect(responses.map((response) => response.statusCode)).toEqual([200, 200]);
    expect(refunds.map(({ amount }) => amount.toString())).toEqual(["100"]);
  });

  test("a refund that stopped halfway is not called done, cannot ship, and can be finished", async () => {
    await paidOrder("halfway");
    jest
      .spyOn(processor, "processRefund")
      .mockRejectedValueOnce(new Error("The connection was lost"));

    expect((await refund("halfway", "first")).statusCode).toBe(500);
    expect(await statusOf("halfway")).toBe("REFUNDING");
    expect(
      (await post("/orders/halfway/ship", { idempotencyKey: "ship" })).statusCode
    ).toBe(409);

    expect((await refund("halfway", "second")).statusCode).toBe(200);
    expect(await statusOf("halfway")).toBe("REFUNDED");
    expect(await refundsOf("halfway")).toHaveLength(1);
    expect((await verifyLedgerBalance("halfway")).balanced).toBe(true);
  });

  test("an order that was not paid cannot be refunded", async () => {
    await newOrder("unpaid");

    expect((await refund("unpaid", "key")).statusCode).toBe(409);
    expect(await refundsOf("unpaid")).toHaveLength(0);
  });
});

test.each([["0"], ["-5"], ["1.00001"], ["abc"], ["1e5"]])(
  "refuses the amount %s",
  async (amount) => {
    const response = await post("/orders", {
      orderId: "bad",
      amount,
      customerId: "cust",
      paymentMethod: "card",
      idempotencyKey: "key"
    });

    expect(response.statusCode).toBe(400);
  }
);
