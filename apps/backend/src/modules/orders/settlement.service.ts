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

const endOf = (day: Date) => new Date(day.getTime() + DAY_MS);

/**
 * Pays sellers for every delivered order created up to the end of one UTC day.
 *
 * Orders from earlier days are included, so an order that was paid or
 * delivered late is never left behind. The rows are written in bulk, because
 * a busy day must fit in one transaction.
 */
export async function dailySettlement(input: DailySettlementInput) {
  const { idempotencyKey } = input;
  const settlementDate = parseDay(input.settlementDate);
  const replay = await findByKey(idempotencyKey, settlementDate);

  if (replay) {
    return replay;
  }

  try {
    return await prisma.$transaction(
      async (tx) => {
        // This update locks the orders. A second run waits here, then finds
        // nothing left to pay.
        const orders = await tx.order.updateManyAndReturn({
          where: {
            status: "DELIVERED",
            createdAt: { lt: endOf(settlementDate) }
          },
          data: { status: "SETTLED", version: { increment: 1 } }
        });
        const last = await tx.settlement.findFirst({
          where: { settlementDate },
          orderBy: { batch: "desc" }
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
        const settlement = await tx.settlement.create({
          data: {
            settlementDate,
            batch: (last?.batch ?? 0) + 1,
            amount: toMoney(total),
            idempotencyKey
          }
        });

        await tx.eventLog.createMany({
          data: payouts.map(({ order, payout }) => ({
            aggregateId: order.id,
            eventType: "SettlementProcessed" as const,
            payload: {
              orderId: order.id,
              settlementId: settlement.id,
              payout: toMoney(payout)
            },
            version: order.version,
            idempotencyKey: `settle:${settlement.id}:${order.id}`
          }))
        });
        await tx.ledgerEntry.createMany({
          data: payouts.flatMap(({ order, payout }) =>
            ledgerRows(order.id, [
              {
                debit: "seller_payout",
                credit: "payment_received",
                amount: payout
              }
            ])
          )
        });

        return settlement;
      },
      { timeout: 60_000 }
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      const winner = await findByKey(idempotencyKey, settlementDate);

      if (winner) {
        return winner;
      }

      throw conflict("Another settlement ran at the same time, try again");
    }

    throw error;
  }
}

/** Paid orders up to that day that cannot be settled yet, by status. */
export async function waitingForSettlement(settlementDate: string) {
  const groups = await prisma.order.groupBy({
    by: ["status"],
    where: {
      status: { in: ["PAID", "FEE_CALCULATED", "SHIPPED"] },
      createdAt: { lt: endOf(parseDay(settlementDate)) }
    },
    _count: true
  });

  return Object.fromEntries(groups.map((group) => [group.status, group._count]));
}
