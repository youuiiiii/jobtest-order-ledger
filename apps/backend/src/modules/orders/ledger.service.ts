import Decimal from "decimal.js";
import type { LedgerAccount } from "@prisma/client";
import { prisma } from "../../db/prisma";
import { notFound } from "./errors";
import { toMoney } from "./money";

/**
 * Checks one order in two ways:
 *
 * - `balance`: all debits minus all credits. Rows are written in pairs, so this
 *   only catches rows that went missing or were changed by hand.
 * - `heldAmount`: customer money still in `payment_received`. Once an order is
 *   settled or refunded this must be zero, or somebody was paid too much or
 *   too little.
 */
export async function verifyLedgerBalance(orderId: string) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { ledgerEntries: true }
  });

  if (!order) {
    throw notFound("Order not found");
  }

  const net = (account?: LedgerAccount) =>
    order.ledgerEntries
      .filter((entry) => !account || entry.account === account)
      .reduce(
        (sum, entry) =>
          sum
            .plus(entry.debit?.toString() ?? 0)
            .minus(entry.credit?.toString() ?? 0),
        new Decimal(0)
      );

  const balance = net();
  const heldAmount = net("payment_received");
  const isClosed = ["SETTLED", "REFUNDED"].includes(order.status);

  return {
    orderId,
    balanced: balance.isZero() && (!isClosed || heldAmount.isZero()),
    balance: toMoney(balance),
    heldAmount: toMoney(heldAmount)
  };
}
