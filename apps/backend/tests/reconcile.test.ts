import { buildApp } from "../src/app";
import { prisma } from "../src/db/prisma";
import {
  dailySettlement,
  reconcile,
  refundPayment
} from "../src/modules/orders/order.service";
import {
  deliveredOrder,
  emptyDatabase,
  newOrder,
  paidOrder
} from "./helpers";

// Each test plants one kind of mistake between healthy orders, and expects the
// report to name that mistake and nothing else.

const today = new Date().toISOString().slice(0, 10);
const report = async () => (await reconcile()).differences;

/** The database refuses these mistakes, so its triggers are off while planting. */
async function plant(sql: string) {
  await prisma.$transaction([
    prisma.$executeRawUnsafe("SET LOCAL session_replication_role = replica"),
    prisma.$executeRawUnsafe(sql)
  ]);
}

beforeEach(async () => {
  await emptyDatabase();
  await newOrder("created");
  await newOrder("declined", { customerId: "cust_declined" });
  await paidOrder("paid");
  await paidOrder("refunded");
  await refundPayment({ orderId: "refunded", idempotencyKey: "refund" });
  await deliveredOrder("settled", { amount: "0.0150" });
  await dailySettlement({ settlementDate: today, idempotencyKey: "settle" });
});
afterAll(() => prisma.$disconnect());

test("healthy orders in every state give no differences", async () => {
  const app = buildApp();
  await app.inject({
    method: "POST",
    url: "/orders/declined/pay",
    payload: { amount: "100", idempotencyKey: "declined" }
  });
  const response = await app.inject({ method: "GET", url: "/reconcile" });

  expect(response.json()).toMatchObject({ orders: 5, differences: [] });
  await app.close();
});

test("an order declined before the opening entry was given back", async () => {
  // What the older version saved: the event, without the reversal.
  await plant(`
    INSERT INTO "EventLog" ("id", "aggregateId", "eventType", "payload", "version", "idempotencyKey")
    VALUES ('old', 'declined', 'PaymentFailed', '{"amount": "100.0000"}', 2, 'old')`);
  await plant(`
    UPDATE "Order" SET "status" = 'FAILED', "version" = 2 WHERE "id" = 'declined'`);

  expect(await report()).toEqual([
    {
      check: "events and ledger",
      id: "declined",
      expected: "order_balance: debit 100.0000, credit 100.0000",
      found: "order_balance: debit 100.0000, credit 0.0000"
    },
    {
      check: "events and ledger",
      id: "declined",
      expected: "order_pending: debit 100.0000, credit 100.0000",
      found: "order_pending: debit 0.0000, credit 100.0000"
    }
  ]);
});

test("an order whose status does not follow from its events", async () => {
  await plant(`UPDATE "Order" SET "status" = 'SHIPPED' WHERE "id" = 'paid'`);

  expect(await report()).toEqual([
    {
      check: "order and its events",
      id: "paid",
      expected: "FEE_CALCULATED, 100.0000, 4 events",
      found: "SHIPPED, 100.0000, version 4"
    }
  ]);
});

test("an order whose amount was changed", async () => {
  await plant(`UPDATE "Order" SET "amount" = 90 WHERE "id" = 'created'`);

  expect(await report()).toMatchObject([
    { check: "order and its events", id: "created" }
  ]);
});

test("an order without events", async () => {
  await plant(`
    INSERT INTO "Order" ("id", "amount", "customerId", "paymentMethod", "updatedAt")
    VALUES ('silent', 5, 'cust', 'card', now())`);

  expect(await report()).toMatchObject([
    { check: "order and its events", id: "silent" }
  ]);
});

test("a ledger row that went missing", async () => {
  await plant(`
    DELETE FROM "LedgerEntry" WHERE "orderId" = 'paid' AND "account" = 'fees_owed'`);

  expect(await report()).toEqual([
    {
      check: "events and ledger",
      id: "paid",
      expected: "fees_owed: debit 3.0000, credit 0.0000",
      found: "fees_owed: debit 0.0000, credit 0.0000"
    }
  ]);
});

test("a pair of ledger rows that balances but follows from no event", async () => {
  await plant(`
    INSERT INTO "LedgerEntry" ("id", "orderId", "account", "debit", "credit")
    VALUES ('x', 'paid', 'seller_payout', 1, NULL), ('y', 'paid', 'payment_received', NULL, 1)`);

  expect((await report()).map(({ check, found }) => [check, found])).toEqual([
    ["events and ledger", "payment_received: debit 100.0000, credit 4.0000"],
    ["events and ledger", "seller_payout: debit 1.0000, credit 0.0000"]
  ]);
});

test("a payout that is 0.0001 too high in every record", async () => {
  await plant(`
    UPDATE "EventLog" SET "payload" = jsonb_set("payload", '{payout}', '"0.0146"')
    WHERE "eventType" = 'SettlementProcessed'`);
  await plant(`
    UPDATE "LedgerEntry" SET "debit" = "debit" + 0.0001
    WHERE "account" = 'seller_payout'`);
  await plant(`
    UPDATE "LedgerEntry" SET "credit" = 0.0146
    WHERE "account" = 'payment_received' AND "credit" = 0.0145`);
  await plant(`UPDATE "Settlement" SET "amount" = 0.0146`);

  expect(await report()).toEqual([
    {
      check: "fee, payout and order amount",
      id: "settled",
      expected: "fee and payout add up to 0.0150",
      found: "0.0005 + 0.0146"
    }
  ]);
});

test("a charge that no order knows about", async () => {
  await plant(`
    INSERT INTO "ProcessorRecord" ("id", "kind", "orderId", "amount", "idempotencyKey")
    VALUES ('ch_x', 'charge', 'created', 100, 'x')`);

  expect(await report()).toEqual([
    {
      check: "events and payment processor",
      id: "created",
      expected: "charge of 0.0000",
      found: "charge of 100.0000"
    }
  ]);
});

test("a customer who was charged twice", async () => {
  await plant(`
    INSERT INTO "ProcessorRecord" ("id", "kind", "orderId", "amount", "idempotencyKey")
    VALUES ('ch_x', 'charge', 'paid', 100, 'x')`);

  expect(await report()).toMatchObject([
    { id: "paid", expected: "charge of 100.0000", found: "charge of 200.0000" }
  ]);
});

test("a refund that the processor never sent", async () => {
  await plant(`DELETE FROM "ProcessorRecord" WHERE "kind" = 'refund'`);

  expect(await report()).toMatchObject([
    {
      check: "events and payment processor",
      id: "refunded",
      expected: "refund of 100.0000",
      found: "refund of 0.0000"
    }
  ]);
});

test("a settlement with another total than its payouts", async () => {
  await plant(`UPDATE "Settlement" SET "amount" = 7`);

  expect(await report()).toMatchObject([
    {
      check: "settlement and its payouts",
      expected: "payouts of 0.0145",
      found: "settlement of 7.0000"
    }
  ]);
});

test("payouts without a settlement", async () => {
  await plant(`DELETE FROM "Settlement"`);

  expect(await report()).toMatchObject([
    { check: "settlement and its payouts", found: "no settlement" }
  ]);
});
