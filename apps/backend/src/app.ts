import cors from "@fastify/cors";
import Fastify from "fastify";
import { ZodError, z } from "zod";
import { DomainError } from "./modules/orders/errors";
import { orderRoutes } from "./modules/orders/order.routes";
import { StripeError } from "./modules/payments/stripe.mock";

export function buildApp() {
  const app = Fastify({ logger: process.env.NODE_ENV !== "test" });

  app.register(cors, {
    origin: process.env.CORS_ORIGIN ?? "http://localhost:3000"
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply
        .status(400)
        .send({ error: "Invalid request", details: z.flattenError(error) });
    }

    if (error instanceof DomainError) {
      return reply.status(error.statusCode).send({ error: error.message });
    }

    if (error instanceof StripeError) {
      return reply.status(402).send({ error: error.message });
    }

    const { statusCode = 500, message } = error as {
      statusCode?: number;
      message: string;
    };

    if (statusCode < 500) {
      return reply.status(statusCode).send({ error: message });
    }

    request.log.error(error);
    return reply.status(500).send({ error: "Something went wrong" });
  });

  app.get("/health", async () => ({ status: "ok" }));
  app.register(orderRoutes);

  return app;
}
