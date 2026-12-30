import type { LedgerEntry, Order, OrderSummary } from "../types";
import { formatDecimal, formatUnits, toUnits } from "./money";

const PAYMENT: Record<string, string> = {
  CREATED: "Pending",
  FAILED: "Failed",
  REFUNDING: "Being refunded",
  REFUNDED: "Refunded"
};

const NO_PAYOUT: Record<string, string> = {
  FAILED: "payment failed",
  REFUNDING: "being refunded to the customer",
  REFUNDED: "refunded to the customer"
};

export function summarize(
  order: Order | null,
  ledger: LedgerEntry[]
): OrderSummary {
  const amount = order?.amount ?? "0.0000";
  const status = order?.status ?? "CREATED";
  const noPayout = NO_PAYOUT[status];
  const fee = ledger
    .filter((entry) => entry.account === "fees_owed")
    .reduce((sum, { debit, credit }) => sum + toUnits(debit) - toUnits(credit), 0);

  return {
    amount: formatDecimal(amount),
    fee: formatUnits(fee),
    payout: formatUnits(noPayout ? 0 : toUnits(amount) - fee),
    payoutDetail:
      noPayout ?? (status === "SETTLED" ? "paid out" : "not paid out yet"),
    paymentStatus: PAYMENT[status] ?? "Confirmed"
  };
}
