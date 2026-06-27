import { prisma } from "../../db/prisma";
import type { OrderMutationInput } from "./order.types";

export async function shipOrder(input: OrderMutationInput) {
  return recordOrderStatusEvent({
    ...input,
    expectedStatuses: ["FEE_CALCULATED"],
    nextStatus: "SHIPPED",
    eventType: "OrderShipped",
    errorMessage: "Invalid transition: shipping requires calculated fees"
  });
}

export async function deliverOrder(input: OrderMutationInput) {
  return recordOrderStatusEvent({
    ...input,
    expectedStatuses: ["SHIPPED"],
    nextStatus: "DELIVERED",
    eventType: "OrderDelivered",
    errorMessage: "Invalid transition: delivery requires a shipped order"
  });
}

async function recordOrderStatusEvent(input: OrderMutationInput & {
  expectedStatuses: string[];
  nextStatus: "SHIPPED" | "DELIVERED";
  eventType: "OrderShipped" | "OrderDelivered";
  errorMessage: string;
}) {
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

    if (!input.expectedStatuses.includes(order.status)) {
      throw new Error(input.errorMessage);
    }

    const nextVersion = order.version + 1;
    const updated = await tx.order.updateMany({
      where: {
        id: order.id,
        version: order.version,
        status: order.status
      },
      data: {
        status: input.nextStatus,
        version: nextVersion
      }
    });

    if (updated.count !== 1) {
      throw new Error("VersionConflict");
    }

    return tx.eventLog.create({
      data: {
        aggregateId: order.id,
        eventType: input.eventType,
        payload: {
          orderId: order.id
        },
        version: nextVersion,
        idempotencyKey: input.idempotencyKey
      }
    });
  });
}
