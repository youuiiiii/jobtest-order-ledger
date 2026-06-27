import Decimal from "decimal.js";
import { prisma } from "../../db/prisma";
import { toMoney } from "./money";
import type {
  PaymentFailureInput,
  PaymentProcessingInput,
  RecordPaymentInput
} from "./order.types";

export async function recordPaymentProcessing(input: PaymentProcessingInput) {
  const amount = new Decimal(input.amount);

  if (amount.lte(0)) {
    throw new Error("Amount must be greater than zero");
  }

  const existingEvent = await prisma.eventLog.findUnique({
    where: {
      idempotencyKey: input.idempotencyKey
    }
  });

  if (existingEvent) {
    return existingEvent;
  }

  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: {
        id: input.orderId
      }
    });

    if (!order) {
      throw new Error("Order not found");
    }

    if (order.status !== "CREATED") {
      throw new Error("Invalid transition: order is not ready for payment");
    }

    if (!new Decimal(order.amount.toString()).equals(amount)) {
      throw new Error("Payment amount must match order amount");
    }

    const nextVersion = order.version + 1;
    const updated = await tx.order.updateMany({
      where: {
        id: order.id,
        version: order.version,
        status: "CREATED"
      },
      data: {
        version: nextVersion
      }
    });

    if (updated.count !== 1) {
      throw new Error("VersionConflict");
    }

    return tx.eventLog.create({
      data: {
        aggregateId: order.id,
        eventType: "PaymentProcessing",
        payload: {
          orderId: order.id,
          amount: toMoney(amount)
        },
        version: nextVersion,
        idempotencyKey: input.idempotencyKey
      }
    });
  });
}

export async function recordPayment(input: RecordPaymentInput) {
  const amount = new Decimal(input.amount);

  if (amount.lte(0)) {
    throw new Error("Amount must be greater than zero");
  }

  const existingEvent = await prisma.eventLog.findUnique({
    where: {
      idempotencyKey: input.idempotencyKey
    }
  });

  if (existingEvent) {
    return existingEvent;
  }

  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: {
        id: input.orderId
      }
    });

    if (!order) {
      throw new Error("Order not found");
    }

    if (order.status !== "CREATED") {
      throw new Error("Invalid transition: order is not ready for payment");
    }

    if (!new Decimal(order.amount.toString()).equals(amount)) {
      throw new Error("Payment amount must match order amount");
    }

    const nextVersion = order.version + 1;
    const updated = await tx.order.updateMany({
      where: {
        id: order.id,
        version: order.version,
        status: "CREATED"
      },
      data: {
        status: "PAID",
        version: nextVersion,
        stripeChargeId: input.stripeChargeId
      }
    });

    if (updated.count !== 1) {
      throw new Error("VersionConflict");
    }

    const event = await tx.eventLog.create({
      data: {
        aggregateId: order.id,
        eventType: "PaymentConfirmed",
        payload: {
          orderId: order.id,
          amount: toMoney(amount),
          stripeChargeId: input.stripeChargeId
        },
        version: nextVersion,
        idempotencyKey: input.idempotencyKey
      }
    });

    await tx.ledgerEntry.createMany({
      data: [
        {
          orderId: order.id,
          account: "payment_received",
          debit: toMoney(amount),
          credit: null
        },
        {
          orderId: order.id,
          account: "order_balance",
          debit: null,
          credit: toMoney(amount)
        }
      ]
    });

    return event;
  });
}

export async function recordPaymentFailure(input: PaymentFailureInput) {
  const amount = new Decimal(input.amount);

  const existingEvent = await prisma.eventLog.findUnique({
    where: {
      idempotencyKey: input.idempotencyKey
    }
  });

  if (existingEvent) {
    return existingEvent;
  }

  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: {
        id: input.orderId
      }
    });

    if (!order) {
      throw new Error("Order not found");
    }

    if (order.status !== "CREATED") {
      throw new Error("Invalid transition: payment failure requires a payable order");
    }

    const nextVersion = order.version + 1;
    const updated = await tx.order.updateMany({
      where: {
        id: order.id,
        version: order.version,
        status: "CREATED"
      },
      data: {
        status: "FAILED",
        version: nextVersion
      }
    });

    if (updated.count !== 1) {
      throw new Error("VersionConflict");
    }

    return tx.eventLog.create({
      data: {
        aggregateId: order.id,
        eventType: "PaymentFailed",
        payload: {
          orderId: order.id,
          amount: toMoney(amount),
          reason: input.reason
        },
        version: nextVersion,
        idempotencyKey: input.idempotencyKey
      }
    });
  });
}
