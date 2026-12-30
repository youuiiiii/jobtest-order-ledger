import Decimal from "decimal.js";
import type { Order } from "@prisma/client";
import { prisma } from "../../db/prisma";
import { processPayment, StripeError } from "../payments/stripe.mock";
import { conflict, notFound } from "./errors";
import { parseAmount, toMoney } from "./money";
import { applyTransition, findReplay } from "./order-transition";
import type {
  PayOrderInput,
  PaymentFailureInput,
  PaymentProcessingInput,
  RecordPaymentInput
} from "./order.types";

function requireOrderAmount(order: Order, amount: Decimal) {
  if (!new Decimal(order.amount.toString()).equals(amount)) {
    throw conflict("Payment amount must match order amount");
  }
}

export async function recordPaymentProcessing(input: PaymentProcessingInput) {
  const amount = parseAmount(input.amount);

  return applyTransition({
    ...input,
    request: { amount: input.amount },
    eventType: "PaymentProcessing",
    from: ["CREATED"],
    invalidMessage: "order is not ready for payment",
    build: (order) => {
      requireOrderAmount(order, amount);
      return { payload: { amount: toMoney(amount) } };
    }
  });
}

export async function recordPayment(input: RecordPaymentInput) {
  const { stripeChargeId } = input;
  const amount = parseAmount(input.amount);

  return applyTransition({
    ...input,
    request: { amount: input.amount },
    eventType: "PaymentConfirmed",
    from: ["CREATED"],
    to: "PAID",
    invalidMessage: "order is not ready for payment",
    build: (order) => {
      requireOrderAmount(order, amount);
      return {
        payload: { amount: toMoney(amount), stripeChargeId },
        stripeChargeId,
        entries: [
          { debit: "payment_received", credit: "order_balance", amount }
        ]
      };
    }
  });
}

export async function recordPaymentFailure(input: PaymentFailureInput) {
  const amount = parseAmount(input.amount);

  return applyTransition({
    ...input,
    eventType: "PaymentFailed",
    from: ["CREATED"],
    to: "FAILED",
    invalidMessage: "payment failure requires a payable order",
    build: (order) => {
      requireOrderAmount(order, amount);
      return {
        payload: { amount: toMoney(amount), reason: input.reason },
        // Nobody will pay this order, so its opening entry is given back.
        entries: [{ debit: "order_pending", credit: "order_balance", amount }]
      };
    }
  });
}

/**
 * Charges the customer and records the result.
 *
 * An order is charged once at most. The processor gets a key made from the
 * order, not from the request, so a second device or a new click after a crash
 * gets the first charge back.
 */
export async function payOrder({
  orderId,
  amount,
  idempotencyKey
}: PayOrderInput) {
  parseAmount(amount);

  const replay = await findReplay(idempotencyKey, orderId, "PaymentConfirmed", {
    amount
  });

  if (replay) {
    return replay;
  }

  const order = await prisma.order.findUnique({ where: { id: orderId } });

  if (!order) {
    throw notFound("Order not found");
  }

  await recordPaymentProcessing({
    orderId,
    amount,
    idempotencyKey: `${idempotencyKey}:processing`
  });

  try {
    const { chargeId } = await processPayment({
      orderId,
      amount,
      customerId: order.customerId,
      idempotencyKey: `pay:${orderId}`
    });

    return await recordPayment({
      orderId,
      amount,
      stripeChargeId: chargeId,
      idempotencyKey
    });
  } catch (error) {
    if (error instanceof StripeError) {
      await recordPaymentFailure({
        orderId,
        amount,
        reason: error.message,
        idempotencyKey: `${idempotencyKey}:failed`
      });
    }

    throw error;
  }
}
