import { prisma } from "../../db/prisma";
import { processRefund } from "../payments/stripe.mock";
import { conflict, notFound } from "./errors";
import { splitAmount, toMoney } from "./money";
import { applyTransition, findReplay } from "./order-transition";
import type { OrderMutationInput } from "./order.types";

const invalidMessage = "refund requires a paid order that has not shipped";

/**
 * Gives the customer the full amount back.
 *
 * The order is REFUNDING until the processor has sent the money, so it cannot
 * be shipped in between. If the server stops halfway, the next refund request
 * finishes the job. The processor key is made from the order, so the money is
 * sent once.
 */
export async function refundPayment(input: OrderMutationInput) {
  const { orderId, idempotencyKey } = input;
  const replay = await findReplay(idempotencyKey, orderId, "PaymentRefunded");

  if (replay) {
    return replay;
  }

  const order = await prisma.order.findUnique({ where: { id: orderId } });

  if (!order) {
    throw notFound("Order not found");
  }

  if (!order.stripeChargeId) {
    throw conflict(`Invalid transition: ${invalidMessage}`);
  }

  if (order.status !== "REFUNDING") {
    await applyTransition({
      orderId,
      idempotencyKey: `${idempotencyKey}:requested`,
      eventType: "RefundRequested",
      from: ["PAID", "FEE_CALCULATED"],
      to: "REFUNDING",
      invalidMessage,
      build: () => ({ payload: { amount: toMoney(order.amount.toString()) } })
    });
  }

  await processRefund({
    chargeId: order.stripeChargeId,
    idempotencyKey: `refund:${orderId}`
  });

  const { amount, fee } = splitAmount(order.amount);
  const feeEvent = await prisma.eventLog.findFirst({
    where: { aggregateId: orderId, eventType: "FeeCalculated" }
  });

  return applyTransition({
    ...input,
    eventType: "PaymentRefunded",
    from: ["REFUNDING"],
    to: "REFUNDED",
    invalidMessage,
    build: () => ({
      payload: { amount: toMoney(amount) },
      entries: [
        { debit: "customer_refund", credit: "payment_received", amount },
        ...(feeEvent && !fee.isZero()
          ? [
              {
                debit: "payment_received" as const,
                credit: "fees_owed" as const,
                amount: fee
              }
            ]
          : [])
      ]
    })
  });
}
