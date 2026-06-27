import Decimal from "decimal.js";
import { prisma } from "../../db/prisma";
import { toMoney } from "./money";

export async function verifyLedgerBalance(orderId: string) {
  const ledger = await prisma.ledgerEntry.findMany({
    where: {
      orderId
    }
  });

  const balance = ledger.reduce((sum, entry) => {
    const debit = entry.debit ? new Decimal(entry.debit.toString()) : new Decimal(0);
    const credit = entry.credit ? new Decimal(entry.credit.toString()) : new Decimal(0);
    return sum.plus(debit).minus(credit);
  }, new Decimal(0));

  return {
    orderId,
    balanced: balance.equals(0),
    balance: toMoney(balance)
  };
}
