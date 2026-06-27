import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  calculateFees,
  dailySettlement,
  recordOrder,
  recordPayment,
  verifyLedgerBalance
} from "./order.service";
import { prisma } from "../../db/prisma";
import { processPayment } from "../payments/stripe.mock";

const createOrderSchema = z.object({
  orderId: z.string().min(1),
  amount: z.string().min(1),
  customerId: z.string().min(1),
  paymentMethod: z.string().min(1),
  idempotencyKey: z.string().min(1)
});

const paymentSchema = z.object({
  amount: z.string().min(1),
  idempotencyKey: z.string().min(1)
});

const mutationSchema = z.object({
  idempotencyKey: z.string().min(1)
});

const settlementSchema = z.object({
  settlementDate: z.string().min(1),
  idempotencyKey: z.string().min(1)
});

export async function orderRoutes(app: FastifyInstance) {
  app.post("/orders", async (request, reply) => {
    const parsed = createOrderSchema.safeParse(request.body);

    if (!parsed.success) {
      return reply.status(400).send({
        error: "Invalid request body",
        details: parsed.error.flatten()
      });
    }

    try {
      const event = await recordOrder(parsed.data);

      return reply.status(201).send({
        message: "Order recorded",
        event
      });
    } catch (error) {
      return reply.status(400).send({
        error: error instanceof Error ? error.message : "Unknown error"
      });
    }
  });

  app.get("/orders/:id", async (request, reply) => {
    const params = request.params as { id: string };

    const order = await prisma.order.findUnique({
      where: {
        id: params.id
      },
      include: {
        events: {
          orderBy: {
            version: "asc"
          }
        },
        ledgerEntries: {
          orderBy: {
            timestamp: "asc"
          }
        }
      }
    });

    if (!order) {
      return reply.status(404).send({
        error: "Order not found"
      });
    }

    return order;
  });

  app.post("/orders/:id/pay", async (request, reply) => {
    const params = request.params as { id: string };
    const parsed = paymentSchema.safeParse(request.body);

    if (!parsed.success) {
      return reply.status(400).send({
        error: "Invalid request body",
        details: parsed.error.flatten()
      });
    }

    const order = await prisma.order.findUnique({
      where: {
        id: params.id
      }
    });

    if (!order) {
      return reply.status(404).send({
        error: "Order not found"
      });
    }

    try {
      const payment = await processPayment({
        orderId: order.id,
        amount: parsed.data.amount,
        customerId: order.customerId
      });
      const event = await recordPayment({
        orderId: order.id,
        amount: parsed.data.amount,
        stripeChargeId: payment.chargeId,
        idempotencyKey: parsed.data.idempotencyKey
      });

      return reply.send({
        message: "Payment recorded",
        event
      });
    } catch (error) {
      return reply.status(400).send({
        error: error instanceof Error ? error.message : "Unknown error"
      });
    }
  });

  app.post("/orders/:id/fees", async (request, reply) => {
    const params = request.params as { id: string };
    const parsed = mutationSchema.safeParse(request.body);

    if (!parsed.success) {
      return reply.status(400).send({
        error: "Invalid request body",
        details: parsed.error.flatten()
      });
    }

    try {
      const event = await calculateFees({
        orderId: params.id,
        idempotencyKey: parsed.data.idempotencyKey
      });

      return reply.send({
        message: "Fees calculated",
        event
      });
    } catch (error) {
      return reply.status(400).send({
        error: error instanceof Error ? error.message : "Unknown error"
      });
    }
  });

  app.get("/orders/:id/ledger", async (request) => {
    const params = request.params as { id: string };

    const ledger = await prisma.ledgerEntry.findMany({
      where: {
        orderId: params.id
      },
      orderBy: {
        timestamp: "asc"
      }
    });

    return {
      orderId: params.id,
      ledger
    };
  });

  app.post("/settle", async (request, reply) => {
    const parsed = settlementSchema.safeParse(request.body);

    if (!parsed.success) {
      return reply.status(400).send({
        error: "Invalid request body",
        details: parsed.error.flatten()
      });
    }

    try {
      const settlement = await dailySettlement(parsed.data);

      return reply.send({
        message: "Settlement processed",
        settlement
      });
    } catch (error) {
      return reply.status(400).send({
        error: error instanceof Error ? error.message : "Unknown error"
      });
    }
  });

  app.get("/verify-ledger/:id", async (request) => {
    const params = request.params as { id: string };

    return verifyLedgerBalance(params.id);
  });
}
