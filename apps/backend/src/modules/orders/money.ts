import Decimal from "decimal.js";
import { invalidInput } from "./errors";

export const FEE_RATE = new Decimal("0.03");

export function toMoney(value: Decimal.Value) {
  return new Decimal(value).toDecimalPlaces(4).toFixed(4);
}

export function parseAmount(value: string) {
  if (!/^\d{1,14}(\.\d{1,4})?$/.test(value)) {
    throw invalidInput("Amount must be a number with at most 4 decimal places");
  }

  const amount = new Decimal(value);

  if (amount.lte(0)) {
    throw invalidInput("Amount must be greater than zero");
  }

  return amount;
}

/**
 * Splits an order into the platform fee and the seller payout.
 * Only the fee is rounded. The payout is what is left, so the two always add
 * up to the order amount.
 */
export function splitAmount(orderAmount: { toString(): string }) {
  const amount = new Decimal(orderAmount.toString());
  const fee = amount.mul(FEE_RATE).toDecimalPlaces(4);

  return { amount, fee, payout: amount.minus(fee) };
}
