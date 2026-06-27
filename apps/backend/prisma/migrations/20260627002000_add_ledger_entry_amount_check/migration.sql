ALTER TABLE "LedgerEntry"
ADD CONSTRAINT "LedgerEntry_debit_or_credit_check"
CHECK (
  ("debit" IS NOT NULL AND "credit" IS NULL)
  OR ("debit" IS NULL AND "credit" IS NOT NULL)
);
