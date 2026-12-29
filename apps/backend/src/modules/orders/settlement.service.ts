import Decimal from "decimal.js";
import { prisma } from "../../db/prisma";
import { conflict, invalidInput } from "./errors";
import { splitAmount, toMoney } from "./money";
import { isUniqueViolation, ledgerRows } from "./order-transition";
import type { DailySettlementInput } from "./order.types";

const DAY_MS = 24 * 60 * 60 * 1000;

function parseDay(value: string) {
  const day = new Date(`${value}T00:00:00.000Z`);

  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value) {
    throw invalidInput("Invalid settlementDate, expected YYYY-MM-DD");
  }

  return day;
}

async function findByKey(idempotencyKey: string, day: Date) {
  const settlement = await prisma.settlement.findUnique({
    where: { idempotencyKey }
  });

  if (settlement && settlement.settlementDate.getTime() !== day.getTime()) {
    throw conflict("This idempotency key was already used for another request");
  }

  return settlement;
}

/**
 * Pays sellers for the orders created on one UTC day.
 *
 * An order can be paid for after its day was already settled. Running the same
 * day again picks those up in a new batch, so no payout is left behind. When
 * there is nothing new, the last batch is returned.
 */
export async function dailySettlement(input: DailySettlementInput) {
  const { idempotencyKey } = input;
  const settlementDate = parseDay(input.settlementDate);
  const replay = await findByKey(idempotencyKey, settlementDate);

  if (replay) {
    return replay;
  }

  const findLastBatch = () =>
    prisma.settlement.findFirst({
      where: { settlementDate },
      orderBy: { batch: "desc" }
    });

  try {
    return await prisma.$transaction(async (tx) => {
      const last = await tx.settlement.findFirst({
        where: { settlementDate },
        orderBy: { batch: "desc" }
      });
      const orders = await tx.order.findMany({
        where: {
          status: { in: ["FEE_CALCULATED", "SHIPPED", "DELIVERED"] },
          createdAt: {
            gte: settlementDate,
            lt: new Date(settlementDate.getTime() + DAY_MS)
          }
        },
        orderBy: { createdAt: "asc" }
      });

      if (last && orders.length === 0) {
        return last;
      }

      const payouts = orders.map((order) => ({
        order,
        payout: splitAmount(order.amount).payout
      }));
      const total = payouts.reduce(
        (sum, { payout }) => sum.plus(payout),
        new Decimal(0)
      );
      // The unique (settlementDate, batch) lets only one of two runs through.
      const settlement = await tx.settlement.create({
        data: {
          settlementDate,
          batch: (last?.batch ?? 0) + 1,
          amount: toMoney(total),
          idempotencyKey
        }
      });

      for (const [index, { order, payout }] of payouts.entries()) {
        const version = order.version + 1;
        const updated = await tx.order.updateMany({
          where: { id: order.id, version: order.version, status: order.status },
          data: { status: "SETTLED", version }
        });

        if (updated.count !== 1) {
          throw conflict("VersionConflict");
        }

        await tx.eventLog.create({
          data: {
            aggregateId: order.id,
            eventType: "SettlementProcessed",
            payload: {
              orderId: order.id,
              settlementId: settlement.id,
              payout: toMoney(payout)
            },
            version,
            idempotencyKey:
              index === 0 ? idempotencyKey : `${idempotencyKey}:${order.id}`
          }
        });
        await tx.ledgerEntry.createMany({
          data: ledgerRows(order.id, [
            {
              debit: "seller_payout",
              credit: "payment_received",
              amount: payout
            }
          ])
        });
      }

      return settlement;
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      const winner =
        (await findByKey(idempotencyKey, settlementDate)) ??
        (await findLastBatch());

      if (winner) {
        return winner;
      }
    }

    throw error;
  }
}
