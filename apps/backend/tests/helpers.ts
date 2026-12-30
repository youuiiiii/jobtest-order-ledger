import { prisma } from "../src/db/prisma";
import {
  calculateFees,
  deliverOrder,
  payOrder,
  recordOrder,
  shipOrder
} from "../src/modules/orders/order.service";

/** Every test file starts empty, because a settlement pays all older orders. */
export async function emptyDatabase() {
  const { hostname } = new URL(process.env.DATABASE_URL ?? "");

  if (!["localhost", "127.0.0.1"].includes(hostname)) {
    throw new Error("The tests empty the database, so they only run locally");
  }

  await prisma.$executeRaw`
    TRUNCATE "Order", "EventLog", "LedgerEntry", "Settlement", "ProcessorRecord"`;
}

type Options = { amount?: string; createdAt?: string; customerId?: string };

export async function newOrder(orderId: string, options: Options = {}) {
  await recordOrder({
    orderId,
    amount: options.amount ?? "100.0000",
    customerId: options.customerId ?? "cust",
    paymentMethod: "card",
    idempotencyKey: `${orderId}:create`
  });

  if (options.createdAt) {
    await prisma.order.update({
      where: { id: orderId },
      data: { createdAt: new Date(options.createdAt) }
    });
  }

  return orderId;
}

export async function paidOrder(orderId: string, options: Options = {}) {
  await newOrder(orderId, options);
  await payOrder({
    orderId,
    amount: options.amount ?? "100.0000",
    idempotencyKey: `${orderId}:pay`
  });
  await calculateFees({ orderId, idempotencyKey: `${orderId}:fee` });

  return orderId;
}

export async function deliveredOrder(orderId: string, options: Options = {}) {
  await paidOrder(orderId, options);
  await shipOrder({ orderId, idempotencyKey: `${orderId}:ship` });
  await deliverOrder({ orderId, idempotencyKey: `${orderId}:deliver` });

  return orderId;
}

export const statusOf = async (id: string) =>
  (await prisma.order.findUniqueOrThrow({ where: { id } })).status;

export const chargesOf = (orderId: string) =>
  prisma.processorRecord.count({ where: { orderId, kind: "charge" } });
