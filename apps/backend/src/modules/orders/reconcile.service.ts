import { Prisma } from "@prisma/client";
import { prisma } from "../../db/prisma";

export type Difference = {
  /** What was compared. */
  check: string;
  /** The order, or the settlement, where the two sides disagree. */
  id: string;
  expected: string;
  found: string;
};

// Each query compares two records of the same thing and returns one row for
// every place where they disagree. An empty result means they agree.
const checks: Record<string, Prisma.Sql> = {
  "order and its events": Prisma.sql`
    WITH history AS (
      SELECT
        "aggregateId" AS id,
        COUNT(*) AS events,
        (ARRAY_AGG("eventType"::text ORDER BY "version" DESC)
          FILTER (WHERE "eventType" <> 'PaymentProcessing'))[1] AS last_event,
        MAX(("payload"->>'amount')::numeric)
          FILTER (WHERE "eventType" = 'OrderCreated') AS amount
      FROM "EventLog"
      GROUP BY "aggregateId"
    ),
    meaning (last_event, status) AS (
      VALUES
        ('OrderCreated', 'CREATED'),
        ('PaymentConfirmed', 'PAID'),
        ('PaymentFailed', 'FAILED'),
        ('FeeCalculated', 'FEE_CALCULATED'),
        ('OrderShipped', 'SHIPPED'),
        ('OrderDelivered', 'DELIVERED'),
        ('RefundRequested', 'REFUNDING'),
        ('PaymentRefunded', 'REFUNDED'),
        ('SettlementProcessed', 'SETTLED')
    )
    SELECT
      o."id" AS id,
      FORMAT('%s, %s, %s events', m.status, h.amount::numeric(18,4), COALESCE(h.events, 0)) AS expected,
      FORMAT('%s, %s, version %s', o."status", o."amount", o."version") AS found
    FROM "Order" o
    LEFT JOIN history h ON h.id = o."id"
    LEFT JOIN meaning m ON m.last_event = h.last_event
    WHERE (m.status, h.amount, h.events)
      IS DISTINCT FROM (o."status"::text, o."amount", o."version"::bigint)`,

  "events and ledger": Prisma.sql`
    WITH rules (event, field, debit, credit) AS (
      VALUES
        ('OrderCreated', 'amount', 'order_balance', 'order_pending'),
        ('PaymentConfirmed', 'amount', 'payment_received', 'order_balance'),
        ('PaymentFailed', 'amount', 'order_pending', 'order_balance'),
        ('FeeCalculated', 'fee', 'fees_owed', 'payment_received'),
        ('PaymentRefunded', 'amount', 'customer_refund', 'payment_received'),
        ('SettlementProcessed', 'payout', 'seller_payout', 'payment_received')
    ),
    moves AS (
      SELECT e."aggregateId" AS id, r.debit, r.credit, (e."payload"->>r.field)::numeric AS amount
      FROM "EventLog" e
      JOIN rules r ON r.event = e."eventType"::text
      UNION ALL
      -- A refund also gives the fee back, if it was taken.
      SELECT fee."aggregateId", 'payment_received', 'fees_owed', (fee."payload"->>'fee')::numeric
      FROM "EventLog" fee
      JOIN "EventLog" refund
        ON refund."aggregateId" = fee."aggregateId" AND refund."eventType" = 'PaymentRefunded'
      WHERE fee."eventType" = 'FeeCalculated'
    ),
    expected AS (
      SELECT id, account, SUM(debit) AS debit, SUM(credit) AS credit
      FROM (
        SELECT id, debit AS account, amount AS debit, 0 AS credit FROM moves
        UNION ALL
        SELECT id, credit, 0, amount FROM moves
      ) sides
      GROUP BY id, account
    ),
    found AS (
      SELECT
        "orderId" AS id,
        "account"::text AS account,
        SUM(COALESCE("debit", 0)) AS debit,
        SUM(COALESCE("credit", 0)) AS credit
      FROM "LedgerEntry"
      GROUP BY "orderId", "account"
    )
    SELECT
      id,
      FORMAT('%s: debit %s, credit %s', account,
        COALESCE(e.debit, 0)::numeric(18,4), COALESCE(e.credit, 0)::numeric(18,4)) AS expected,
      FORMAT('%s: debit %s, credit %s', account,
        COALESCE(f.debit, 0)::numeric(18,4), COALESCE(f.credit, 0)::numeric(18,4)) AS found
    FROM expected e
    FULL JOIN found f USING (id, account)
    WHERE COALESCE(e.debit, 0) <> COALESCE(f.debit, 0)
      OR COALESCE(e.credit, 0) <> COALESCE(f.credit, 0)`,

  "fee, payout and order amount": Prisma.sql`
    SELECT
      o."id" AS id,
      FORMAT('fee and payout add up to %s', o."amount") AS expected,
      FORMAT('%s + %s', fee."payload"->>'fee', payout."payload"->>'payout') AS found
    FROM "Order" o
    JOIN "EventLog" fee ON fee."aggregateId" = o."id" AND fee."eventType" = 'FeeCalculated'
    JOIN "EventLog" payout
      ON payout."aggregateId" = o."id" AND payout."eventType" = 'SettlementProcessed'
    WHERE (fee."payload"->>'fee')::numeric + (payout."payload"->>'payout')::numeric <> o."amount"`,

  "events and payment processor": Prisma.sql`
    WITH ours AS (
      SELECT
        "aggregateId" AS id,
        CASE "eventType" WHEN 'PaymentConfirmed' THEN 'charge' ELSE 'refund' END AS kind,
        SUM(("payload"->>'amount')::numeric) AS amount
      FROM "EventLog"
      WHERE "eventType" IN ('PaymentConfirmed', 'PaymentRefunded')
      GROUP BY 1, 2
    ),
    theirs AS (
      SELECT "orderId" AS id, "kind"::text AS kind, SUM("amount") AS amount
      FROM "ProcessorRecord"
      GROUP BY 1, 2
    )
    SELECT
      id,
      FORMAT('%s of %s', kind, COALESCE(ours.amount, 0)::numeric(18,4)) AS expected,
      FORMAT('%s of %s', kind, COALESCE(theirs.amount, 0)::numeric(18,4)) AS found
    FROM ours
    FULL JOIN theirs USING (id, kind)
    WHERE COALESCE(ours.amount, 0) <> COALESCE(theirs.amount, 0)`,

  "settlement and its payouts": Prisma.sql`
    WITH payouts AS (
      SELECT "payload"->>'settlementId' AS id, SUM(("payload"->>'payout')::numeric) AS amount
      FROM "EventLog"
      WHERE "eventType" = 'SettlementProcessed'
      GROUP BY 1
    )
    SELECT
      id,
      FORMAT('payouts of %s', COALESCE(p.amount, 0)::numeric(18,4)) AS expected,
      COALESCE('settlement of ' || s."amount", 'no settlement') AS found
    FROM payouts p
    FULL JOIN "Settlement" s USING (id)
    WHERE COALESCE(p.amount, 0) IS DISTINCT FROM s."amount"`
};

/**
 * Compares orders, events, ledger, processor and settlements over the whole
 * database. All queries read the same snapshot, so work that is saved while
 * the report runs cannot look like a difference.
 */
export async function reconcile() {
  return prisma.$transaction(
    async (tx) => {
      const differences: Difference[] = [];

      for (const [check, sql] of Object.entries(checks)) {
        const rows = await tx.$queryRaw<Omit<Difference, "check">[]>(
          Prisma.sql`${sql} ORDER BY id, found`
        );
        differences.push(...rows.map((row) => ({ check, ...row })));
      }

      return {
        orders: await tx.order.count(),
        checks: Object.keys(checks),
        differences
      };
    },
    { isolationLevel: "RepeatableRead", timeout: 60_000 }
  );
}
