import Decimal from "decimal.js";

export const FEE_RATE = new Decimal("0.03");

export function toMoney(value: Decimal.Value) {
  return new Decimal(value).toDecimalPlaces(4).toFixed(4);
}
