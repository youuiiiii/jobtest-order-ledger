import { splitAmount, toMoney } from "./money";
import { applyTransition } from "./order-transition";
import type { OrderMutationInput } from "./order.types";

export async function calculateFees(input: OrderMutationInput) {
  return applyTransition({
    ...input,
    eventType: "FeeCalculated",
    from: ["PAID"],
    to: "FEE_CALCULATED",
    invalidMessage: "fees require a paid order",
    build: (order) => {
      const { amount, fee } = splitAmount(order.amount);

      return {
        payload: { amount: toMoney(amount), fee: toMoney(fee) },
        // Three percent of a very small order rounds down to nothing.
        entries: fee.isZero()
          ? []
          : [{ debit: "fees_owed", credit: "payment_received", amount: fee }]
      };
    }
  });
}
