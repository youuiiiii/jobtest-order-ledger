import { prisma } from "../../db/prisma";
import { conflict } from "./errors";
import { parseAmount, toMoney } from "./money";
import { findReplay, isUniqueViolation, ledgerRows } from "./order-transition";
import type { RecordOrderInput } from "./order.types";

export async function recordOrder(input: RecordOrderInput) {
  const { orderId, customerId, paymentMethod, idempotencyKey } = input;
  const amount = parseAmount(input.amount);
  const findEarlier = () =>
    findReplay(idempotencyKey, orderId, "OrderCreated", {
      amount: input.amount,
      customerId,
      paymentMethod
    });
  const replay = await findEarlier();

  if (replay) {
    return replay;
  }

  try {
    return await prisma.$transaction(async (tx) => {
      await tx.order.create({
        data: {
          id: orderId,
          amount: toMoney(amount),
          customerId,
          paymentMethod,
          version: 1
        }
      });

      const event = await tx.eventLog.create({
        data: {
          aggregateId: orderId,
          eventType: "OrderCreated",
          payload: {
            orderId,
            amount: toMoney(amount),
            customerId,
            paymentMethod
          },
          version: 1,
          idempotencyKey
        }
      });

      await tx.ledgerEntry.createMany({
        data: ledgerRows(orderId, [
          { debit: "order_balance", credit: "order_pending", amount }
        ])
      });

      return event;
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      const winner = await findEarlier();

      if (winner) {
        return winner;
      }

      throw conflict("An order with this ID already exists");
    }

    throw error;
  }
}
