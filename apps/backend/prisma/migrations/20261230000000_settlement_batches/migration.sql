-- A day can be settled again to pay out orders that were paid late.
ALTER TABLE "Settlement" ADD COLUMN "batch" INTEGER NOT NULL DEFAULT 1;

DROP INDEX "Settlement_settlementDate_key";

CREATE UNIQUE INDEX "Settlement_settlementDate_batch_key" ON "Settlement"("settlementDate", "batch");
