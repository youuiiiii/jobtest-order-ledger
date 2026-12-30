-- What the stand-in payment processor remembers. It has no foreign key to
-- "Order" on purpose: a real processor is another system.
CREATE TYPE "ProcessorKind" AS ENUM ('charge', 'refund');

CREATE TABLE "ProcessorRecord" (
    "id" TEXT NOT NULL,
    "kind" "ProcessorKind" NOT NULL,
    "orderId" TEXT NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProcessorRecord_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProcessorRecord_idempotencyKey_key" ON "ProcessorRecord"("idempotencyKey");
CREATE INDEX "ProcessorRecord_orderId_idx" ON "ProcessorRecord"("orderId");

-- Charges made before this migration were only kept in memory. Refunds are not
-- filled in, because the old code never sent them. The report shows them.
INSERT INTO "ProcessorRecord" ("id", "kind", "orderId", "amount", "idempotencyKey")
SELECT "stripeChargeId", 'charge', "id", "amount", 'pay:' || "id"
FROM "Order"
WHERE "stripeChargeId" IS NOT NULL
ON CONFLICT DO NOTHING;

-- NOT VALID: the rule holds for every new row, and an old row that breaks it
-- does not stop the migration.
ALTER TABLE "Order"
ADD CONSTRAINT "Order_amount_check" CHECK ("amount" > 0) NOT VALID;

ALTER TABLE "LedgerEntry"
ADD CONSTRAINT "LedgerEntry_amount_check" CHECK (COALESCE("debit", "credit") > 0) NOT VALID;

ALTER TABLE "Settlement"
ADD CONSTRAINT "Settlement_amount_check" CHECK ("amount" >= 0) NOT VALID;

ALTER TABLE "ProcessorRecord"
ADD CONSTRAINT "ProcessorRecord_amount_check" CHECK ("amount" > 0);

-- Events and ledger rows can be added, never changed or removed.
CREATE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows cannot be changed or deleted', TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER "EventLog_append_only"
BEFORE UPDATE OR DELETE ON "EventLog"
FOR EACH ROW EXECUTE FUNCTION refuse_change();

CREATE TRIGGER "LedgerEntry_append_only"
BEFORE UPDATE OR DELETE ON "LedgerEntry"
FOR EACH ROW EXECUTE FUNCTION refuse_change();

-- Checked at the end of the transaction, when both halves of an entry are in.
CREATE FUNCTION refuse_unbalanced_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (
    SELECT COALESCE(SUM("debit"), 0) <> COALESCE(SUM("credit"), 0)
    FROM "LedgerEntry"
    WHERE "orderId" = NEW."orderId"
  ) THEN
    RAISE EXCEPTION 'Ledger of order % does not balance', NEW."orderId";
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "LedgerEntry_balanced"
AFTER INSERT ON "LedgerEntry"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION refuse_unbalanced_order();
