import { splitAmount, toMoney } from "./money";
import { applyTransition } from "./order-transition";
import type { OrderMutationInput } from "./order.types";

export async function refundPayment(input: OrderMutationInput) {
  return applyTransition({
    ...input,
    eventType: "PaymentRefunded",
    from: ["PAID", "FEE_CALCULATED"],
    to: "REFUNDED",
    invalidMessage: "refund requires a paid order that has not shipped",
    build: (order) => {
      const { amount, fee } = splitAmount(order.amount);
      const feeWasTaken = order.status === "FEE_CALCULATED" && !fee.isZero();

      return {
        payload: { amount: toMoney(amount) },
        entries: [
          { debit: "customer_refund", credit: "payment_received", amount },
          ...(feeWasTaken
            ? [
                {
                  debit: "payment_received" as const,
                  credit: "fees_owed" as const,
                  amount: fee
                }
              ]
            : [])
        ]
      };
    }
  });
}
