import { applyTransition } from "./order-transition";
import type { OrderMutationInput } from "./order.types";

// No money moves when a parcel does, so these events have no ledger rows.

export async function shipOrder(input: OrderMutationInput) {
  return applyTransition({
    ...input,
    eventType: "OrderShipped",
    from: ["FEE_CALCULATED"],
    to: "SHIPPED",
    invalidMessage: "shipping requires calculated fees",
    build: () => ({})
  });
}

export async function deliverOrder(input: OrderMutationInput) {
  return applyTransition({
    ...input,
    eventType: "OrderDelivered",
    from: ["SHIPPED"],
    to: "DELIVERED",
    invalidMessage: "delivery requires a shipped order",
    build: () => ({})
  });
}
