import {
  EventType,
  LedgerAccount,
  Order,
  OrderStatus,
  Prisma
} from "@prisma/client";
import { prisma } from "../../db/prisma";
import { conflict, notFound } from "./errors";
import { toMoney } from "./money";
import type Decimal from "decimal.js";

type Entry = {
  debit: LedgerAccount;
  credit: LedgerAccount;
  amount: Decimal;
};

type Transition = {
  orderId: string;
  idempotencyKey: string;
  eventType: EventType;
  from: OrderStatus[];
  /** Leave out to keep the current status. */
  to?: OrderStatus;
  invalidMessage: string;
  build: (order: Order) => {
    payload?: Prisma.InputJsonObject;
    entries?: Entry[];
    stripeChargeId?: string;
  };
};

/** Every entry becomes one debit row and one credit row of the same amount. */
export function ledgerRows(
  orderId: string,
  entries: Entry[]
): Prisma.LedgerEntryCreateManyInput[] {
  return entries.flatMap(({ debit, credit, amount }) => [
    { orderId, account: debit, debit: toMoney(amount), credit: null },
    { orderId, account: credit, debit: null, credit: toMoney(amount) }
  ]);
}

/**
 * Returns the event an earlier request with this key created, or null.
 * A key that was used for something else is an error, not a replay.
 */
export async function findReplay(
  idempotencyKey: string,
  orderId: string,
  eventType: EventType
) {
  const event = await prisma.eventLog.findUnique({ where: { idempotencyKey } });

  if (
    event &&
    (event.aggregateId !== orderId || event.eventType !== eventType)
  ) {
    throw conflict("This idempotency key was already used for another request");
  }

  return event;
}

export function isUniqueViolation(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

/**
 * Moves an order to its next state. The status change, the event and the
 * ledger rows are saved together or not at all. The version check makes sure
 * only one of two competing requests wins.
 */
export async function applyTransition(transition: Transition) {
  const { orderId, idempotencyKey, eventType } = transition;
  const replay = await findReplay(idempotencyKey, orderId, eventType);

  if (replay) {
    return replay;
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });

      if (!order) {
        throw notFound("Order not found");
      }

      if (!transition.from.includes(order.status)) {
        throw conflict(`Invalid transition: ${transition.invalidMessage}`);
      }

      const { payload, entries, stripeChargeId } = transition.build(order);
      const version = order.version + 1;
      const updated = await tx.order.updateMany({
        where: { id: order.id, version: order.version, status: order.status },
        data: { status: transition.to ?? order.status, version, stripeChargeId }
      });

      if (updated.count !== 1) {
        throw conflict("VersionConflict");
      }

      const event = await tx.eventLog.create({
        data: {
          aggregateId: order.id,
          eventType,
          payload: { orderId: order.id, ...payload },
          version,
          idempotencyKey
        }
      });

      if (entries?.length) {
        await tx.ledgerEntry.createMany({
          data: ledgerRows(order.id, entries)
        });
      }

      return event;
    });
  } catch (error) {
    // Two requests with the same key at the same moment: the loser returns
    // what the winner saved.
    if (isUniqueViolation(error)) {
      const winner = await findReplay(idempotencyKey, orderId, eventType);

      if (winner) {
        return winner;
      }
    }

    throw error;
  }
}
