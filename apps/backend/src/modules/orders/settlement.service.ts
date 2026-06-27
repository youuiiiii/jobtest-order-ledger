import Decimal from "decimal.js";
import { Prisma } from "@prisma/client";
import { prisma } from "../../db/prisma";
import { FEE_RATE, toMoney } from "./money";
import type { DailySettlementInput } from "./order.types";

function parseSettlementWindow(settlementDateInput: string) {
  const settlementDate = new Date(`${settlementDateInput}T00:00:00.000Z`);

  if (Number.isNaN(settlementDate.getTime())) {
    throw new Error("Invalid settlementDate");
  }

  const nextSettlementDate = new Date(settlementDate);
  nextSettlementDate.setUTCDate(nextSettlementDate.getUTCDate() + 1);

  return {
    settlementDate,
    nextSettlementDate
  };
}

export async function dailySettlement(input: DailySettlementInput) {
  const { settlementDate, nextSettlementDate } = parseSettlementWindow(
    input.settlementDate
  );

  const existingSettlement = await prisma.settlement.findUnique({
    where: {
      idempotencyKey: input.idempotencyKey
    }
  });

  if (existingSettlement) {
    return existingSettlement;
  }

  const existingSettlementForDate = await prisma.settlement.findUnique({
    where: {
      settlementDate
    }
  });

  if (existingSettlementForDate) {
    return existingSettlementForDate;
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const orders = await tx.order.findMany({
        where: {
          status: {
            in: ["FEE_CALCULATED", "SHIPPED", "DELIVERED"]
          },
          createdAt: {
            gte: settlementDate,
            lt: nextSettlementDate
          }
        },
        orderBy: {
          createdAt: "asc"
        }
      });

      const totalPayout = orders.reduce((sum, order) => {
        const amount = new Decimal(order.amount.toString());
        return sum.plus(amount.minus(amount.mul(FEE_RATE)));
      }, new Decimal(0));

      const settlement = await tx.settlement.create({
        data: {
          settlementDate,
          amount: toMoney(totalPayout),
          idempotencyKey: input.idempotencyKey
        }
      });

      for (const [index, order] of orders.entries()) {
        const amount = new Decimal(order.amount.toString());
        const payout = amount.minus(amount.mul(FEE_RATE));
        const nextVersion = order.version + 1;
        const eventIdempotencyKey =
          index === 0 ? input.idempotencyKey : `${input.idempotencyKey}:${order.id}`;

        await tx.eventLog.create({
          data: {
            aggregateId: order.id,
            eventType: "SettlementProcessed",
            payload: {
              orderId: order.id,
              settlementId: settlement.id,
              payout: toMoney(payout)
            },
            version: nextVersion,
            idempotencyKey: eventIdempotencyKey
          }
        });

        await tx.ledgerEntry.createMany({
          data: [
            {
              orderId: order.id,
              account: "seller_payout",
              debit: toMoney(payout),
              credit: null
            },
            {
              orderId: order.id,
              account: "payment_received",
              debit: null,
              credit: toMoney(payout)
            }
          ]
        });

        await tx.order.update({
          where: {
            id: order.id
          },
          data: {
            status: "SETTLED",
            version: nextVersion
          }
        });
      }

      return settlement;
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const settlement = await prisma.settlement.findUnique({
        where: {
          settlementDate
        }
      });

      if (settlement) {
        return settlement;
      }
    }

    throw error;
  }
}
