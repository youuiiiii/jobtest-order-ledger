import Decimal from "decimal.js";
import { LedgerAccount, Prisma } from "@prisma/client";
import { prisma } from "../../db/prisma";
import { FEE_RATE, toMoney } from "./money";
import type { OrderMutationInput } from "./order.types";

export async function refundPayment(input: OrderMutationInput) {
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

    if (!["PAID", "FEE_CALCULATED"].includes(order.status)) {
      throw new Error("Invalid transition: refund requires a paid unsettled order");
    }

    const amount = new Decimal(order.amount.toString());
    const fee = amount.mul(FEE_RATE);
    const nextVersion = order.version + 1;
    const updated = await tx.order.updateMany({
      where: {
        id: order.id,
        version: order.version,
        status: order.status
      },
      data: {
        status: "REFUNDED",
        version: nextVersion
      }
    });

    if (updated.count !== 1) {
      throw new Error("VersionConflict");
    }

    const event = await tx.eventLog.create({
      data: {
        aggregateId: order.id,
        eventType: "PaymentRefunded",
        payload: {
          orderId: order.id,
          amount: toMoney(amount)
        },
        version: nextVersion,
        idempotencyKey: input.idempotencyKey
      }
    });

    const ledgerEntries: Prisma.LedgerEntryCreateManyInput[] = [
      {
        orderId: order.id,
        account: LedgerAccount.customer_refund,
        debit: toMoney(amount),
        credit: null
      },
      {
        orderId: order.id,
        account: LedgerAccount.payment_received,
        debit: null,
        credit: toMoney(amount)
      }
    ];

    if (order.status === "FEE_CALCULATED") {
      ledgerEntries.push(
        {
          orderId: order.id,
          account: LedgerAccount.payment_received,
          debit: toMoney(fee),
          credit: null
        },
        {
          orderId: order.id,
          account: LedgerAccount.fees_owed,
          debit: null,
          credit: toMoney(fee)
        }
      );
    }

    await tx.ledgerEntry.createMany({
      data: ledgerEntries
    });

    return event;
  });
}
