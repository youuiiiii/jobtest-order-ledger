import Decimal from "decimal.js";
import { prisma } from "../../db/prisma";
import type { RecordOrderInput } from "./order.types";

export async function recordOrder(input: RecordOrderInput) {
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
    const order = await tx.order.create({
      data: {
        id: input.orderId,
        amount: input.amount,
        customerId: input.customerId,
        paymentMethod: input.paymentMethod,
        status: "CREATED",
        version: 1
      }
    });

    const event = await tx.eventLog.create({
      data: {
        aggregateId: order.id,
        eventType: "OrderCreated",
        payload: {
          orderId: order.id,
          amount: input.amount,
          customerId: input.customerId,
          paymentMethod: input.paymentMethod
        },
        version: 1,
        idempotencyKey: input.idempotencyKey
      }
    });

    await tx.ledgerEntry.createMany({
      data: [
        {
          orderId: order.id,
          account: "order_balance",
          debit: input.amount,
          credit: null
        },
        {
          orderId: order.id,
          account: "order_pending",
          debit: null,
          credit: input.amount
        }
      ]
    });

    return event;
  });
}
