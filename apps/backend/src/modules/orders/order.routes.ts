import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../../db/prisma";
import { notFound } from "./errors";
import {
  calculateFees,
  dailySettlement,
  deliverOrder,
  payOrder,
  recordOrder,
  reconcile,
  refundPayment,
  shipOrder,
  verifyLedgerBalance,
  waitingForSettlement
} from "./order.service";

const text = z.string().trim().min(1).max(200);

const orderParams = z.object({ id: text });
const createOrderBody = z.object({
  orderId: text,
  amount: text,
  customerId: text,
  paymentMethod: text,
  idempotencyKey: text
});
const paymentBody = z.object({ amount: text, idempotencyKey: text });
const mutationBody = z.object({ idempotencyKey: text });
const settlementBody = z.object({ settlementDate: text, idempotencyKey: text });

// Invalid input and domain errors are turned into responses in app.ts.
export async function orderRoutes(app: FastifyInstance) {
  app.post("/orders", async (request, reply) => {
    const event = await recordOrder(createOrderBody.parse(request.body));

    return reply.status(201).send({ message: "Order recorded", event });
  });

  app.get("/orders/:id", async (request) => {
    const { id } = orderParams.parse(request.params);
    const order = await prisma.order.findUnique({
      where: { id },
      include: {
        events: { orderBy: { version: "asc" } },
        ledgerEntries: { orderBy: { timestamp: "asc" } }
      }
    });

    if (!order) {
      throw notFound("Order not found");
    }

    return order;
  });

  app.post("/orders/:id/pay", async (request) => {
    const { id: orderId } = orderParams.parse(request.params);
    const event = await payOrder({
      orderId,
      ...paymentBody.parse(request.body)
    });

    return { message: "Payment recorded", event };
  });

  const mutations = {
    fees: { run: calculateFees, message: "Fees calculated" },
    refund: { run: refundPayment, message: "Payment refunded" },
    ship: { run: shipOrder, message: "Order shipped" },
    deliver: { run: deliverOrder, message: "Order delivered" }
  };

  for (const [action, { run, message }] of Object.entries(mutations)) {
    app.post(`/orders/:id/${action}`, async (request) => {
      const { id: orderId } = orderParams.parse(request.params);
      const event = await run({ orderId, ...mutationBody.parse(request.body) });

      return { message, event };
    });
  }

  app.get("/orders/:id/ledger", async (request) => {
    const { id: orderId } = orderParams.parse(request.params);
    const ledger = await prisma.ledgerEntry.findMany({
      where: { orderId },
      orderBy: { timestamp: "asc" }
    });

    return { orderId, ledger };
  });

  app.post("/settle", async (request) => {
    const body = settlementBody.parse(request.body);
    const settlement = await dailySettlement(body);
    const waiting = await waitingForSettlement(body.settlementDate);

    return { message: "Settlement processed", settlement, waiting };
  });

  app.get("/verify-ledger/:id", async (request) => {
    return verifyLedgerBalance(orderParams.parse(request.params).id);
  });

  app.get("/reconcile", async () => reconcile());
}
