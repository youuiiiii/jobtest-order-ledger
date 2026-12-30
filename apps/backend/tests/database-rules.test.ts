import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { prisma } from "../src/db/prisma";
import { databaseSsl } from "../src/db/ssl";
import { deliveredOrder, emptyDatabase, newOrder } from "./helpers";

// These tests go around the application and talk to the database directly.

beforeEach(emptyDatabase);
afterAll(() => prisma.$disconnect());

test("events and ledger rows cannot be changed or deleted", async () => {
  await newOrder("order");

  for (const attempt of [
    prisma.eventLog.updateMany({ data: { version: 9 } }),
    prisma.eventLog.deleteMany(),
    prisma.ledgerEntry.updateMany({ data: { orderId: "order" } }),
    prisma.ledgerEntry.deleteMany()
  ]) {
    await expect(attempt).rejects.toThrow("cannot be changed or deleted");
  }
});

test("half an entry is refused", async () => {
  const orderId = await newOrder("order");

  await expect(
    prisma.ledgerEntry.create({
      data: { orderId, account: "seller_payout", debit: "5" }
    })
  ).rejects.toThrow("does not balance");
});

test.each(["0", "-5"])("an amount of %s is refused", async (amount) => {
  const orderId = await newOrder("order");

  await expect(
    prisma.order.update({ where: { id: orderId }, data: { amount } })
  ).rejects.toThrow("Order_amount_check");
  await expect(
    prisma.ledgerEntry.createMany({
      data: [
        { orderId, account: "seller_payout", debit: amount },
        { orderId, account: "payment_received", credit: amount }
      ]
    })
  ).rejects.toThrow("LedgerEntry_amount_check");
});

test("the whole flow is accepted", async () => {
  await expect(deliveredOrder("order")).resolves.toBe("order");
});

test("the migration works on a database that already has rows", async () => {
  const folder = path.join(__dirname, "../prisma/migrations");
  const migrations = readdirSync(folder)
    .filter((name) => /^\d/.test(name))
    .sort()
    .map((name) => readFileSync(path.join(folder, name, "migration.sql"), "utf8"));
  const client = new Client({ connectionString: process.env.DATABASE_URL });

  await client.connect();

  try {
    await client.query("DROP SCHEMA IF EXISTS upgrade CASCADE; CREATE SCHEMA upgrade; SET search_path TO upgrade");

    for (const migration of migrations.slice(0, 4)) await client.query(migration);

    // A paid order, and the zero rows that the first version wrote as a fee.
    await client.query(`
      INSERT INTO "Order" ("id", "amount", "customerId", "paymentMethod", "status", "version", "stripeChargeId", "updatedAt")
      VALUES ('old', 0.0010, 'cust', 'card', 'PAID', 2, 'ch_old_1', now());
      INSERT INTO "LedgerEntry" ("id", "orderId", "account", "debit", "credit")
      VALUES ('a', 'old', 'fees_owed', 0, NULL), ('b', 'old', 'payment_received', NULL, 0);
    `);

    for (const migration of migrations.slice(4)) await client.query(migration);

    const charges = await client.query('SELECT "id", "kind", "idempotencyKey" FROM "ProcessorRecord"');
    const ledger = await client.query('SELECT COUNT(*)::int AS rows FROM "LedgerEntry"');

    expect(charges.rows).toEqual([
      { id: "ch_old_1", kind: "charge", idempotencyKey: "pay:old" }
    ]);
    expect(ledger.rows[0].rows).toBe(2);
  } finally {
    await client.query("DROP SCHEMA IF EXISTS upgrade CASCADE");
    await client.end();
  }
});

test("a hosted database must show a certificate we trust", () => {
  expect(databaseSsl("postgresql://a:b@db.example.com/x", "CA")).toEqual({
    rejectUnauthorized: true,
    ca: "CA"
  });
  expect(databaseSsl("postgresql://a:b@localhost/x")).toBe(false);
});

test("Docker opens the database to this computer only", () => {
  const compose = readFileSync(
    path.join(__dirname, "../../../docker-compose.yml"),
    "utf8"
  );

  expect(compose).toContain('- "127.0.0.1:5432:5432"');
});
