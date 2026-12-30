import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../../db/prisma";

// Stands in for Stripe. `ProcessorRecord` plays the part of Stripe's own
// database: it is written outside our transactions, and only from this file.

export class StripeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StripeError";
  }
}

/** The same key always gives the same record, also for two calls at once. */
async function saveOnce(data: Omit<Prisma.ProcessorRecordCreateInput, "id">) {
  const prefix = data.kind === "charge" ? "ch" : "re";

  await prisma.processorRecord.createMany({
    data: [{ ...data, id: `${prefix}_${randomUUID()}` }],
    skipDuplicates: true
  });

  return prisma.processorRecord.findUniqueOrThrow({
    where: { idempotencyKey: data.idempotencyKey }
  });
}

/** Customers with "declined" in their ID are refused. */
export async function processPayment(input: {
  orderId: string;
  amount: string;
  customerId: string;
  idempotencyKey: string;
}) {
  if (input.customerId.toLowerCase().includes("declined")) {
    throw new StripeError("CardDeclined");
  }

  const { orderId, amount, idempotencyKey } = input;
  const charge = await saveOnce({
    kind: "charge",
    orderId,
    amount,
    idempotencyKey
  });

  return { chargeId: charge.id };
}

export async function processRefund(input: {
  chargeId: string;
  idempotencyKey: string;
}) {
  const charge = await prisma.processorRecord.findFirst({
    where: { id: input.chargeId, kind: "charge" }
  });

  if (!charge) {
    throw new StripeError("UnknownCharge");
  }

  const refund = await saveOnce({
    kind: "refund",
    orderId: charge.orderId,
    amount: charge.amount,
    idempotencyKey: input.idempotencyKey
  });

  return { refundId: refund.id };
}
