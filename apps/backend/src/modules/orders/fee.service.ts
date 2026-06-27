import Decimal from "decimal.js";
import { prisma } from "../../db/prisma";
import { FEE_RATE, toMoney } from "./money";
import type { CalculateFeesInput } from "./order.types";

export async function calculateFees(input: CalculateFeesInput) {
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

    if (order.status !== "PAID") {
      throw new Error("Invalid transition: fees require a paid order");
    }

    const fee = new Decimal(order.amount.toString()).mul(FEE_RATE);
    const nextVersion = order.version + 1;
    const updated = await tx.order.updateMany({
      where: {
        id: order.id,
        version: order.version,
        status: "PAID"
      },
      data: {
        status: "FEE_CALCULATED",
        version: nextVersion
      }
    });

    if (updated.count !== 1) {
      throw new Error("VersionConflict");
    }

    const event = await tx.eventLog.create({
      data: {
        aggregateId: order.id,
        eventType: "FeeCalculated",
        payload: {
          orderId: order.id,
          amount: toMoney(order.amount.toString()),
          fee: toMoney(fee)
        },
        version: nextVersion,
        idempotencyKey: input.idempotencyKey
      }
    });

    await tx.ledgerEntry.createMany({
      data: [
        {
          orderId: order.id,
          account: "fees_owed",
          debit: toMoney(fee),
          credit: null
        },
        {
          orderId: order.id,
          account: "payment_received",
          debit: null,
          credit: toMoney(fee)
        }
      ]
    });

    return event;
  });
}
