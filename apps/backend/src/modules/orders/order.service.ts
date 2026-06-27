import Decimal from "decimal.js";
import { LedgerAccount, Prisma } from "@prisma/client";
import { prisma } from "../../db/prisma";

type RecordOrderInput = {
  orderId: string;
  amount: string;
  customerId: string;
  paymentMethod: string;
  idempotencyKey: string;
};

type RecordPaymentInput = {
  orderId: string;
  amount: string;
  stripeChargeId: string;
  idempotencyKey: string;
};

type PaymentProcessingInput = {
  orderId: string;
  amount: string;
  idempotencyKey: string;
};

type PaymentFailureInput = {
  orderId: string;
  amount: string;
  reason: string;
  idempotencyKey: string;
};

type CalculateFeesInput = {
  orderId: string;
  idempotencyKey: string;
};

type OrderMutationInput = {
  orderId: string;
  idempotencyKey: string;
};

type DailySettlementInput = {
  settlementDate: string;
  idempotencyKey: string;
};

const FEE_RATE = new Decimal("0.03");

function toMoney(value: Decimal.Value) {
  return new Decimal(value).toDecimalPlaces(4).toFixed(4);
}

function parseSettlementWindow(settlementDateInput: string) {
  const settlementDate = new Date(`${settlementDateInput}T00:00:00.000Z`);

  if (Number.isNaN(settlementDate.getTime())) {
    throw new Error("Invalid settlementDate");
  }

  const nextSettlementDate = new Date(settlementDate);
  nextSettlementDate.setUTCDate(nextSettlementDate.getUTCDate() + 1);

  return {
    settlementDate,
    nextSettlementDate
  };
}

export async function recordOrder(input: RecordOrderInput) {
  const amount = new Decimal(input.amount);

  if (amount.lte(0)) {
    throw new Error("Amount must be greater than zero");
  }

  const existingEvent = await prisma.eventLog.findUnique({
    where: {
      idempotencyKey: input.idempotencyKey
    }
  });

  if (existingEvent) {
    return existingEvent;
  }

  return prisma.$transaction(async (tx) => {
    const order = await tx.order.create({
      data: {
        id: input.orderId,
        amount: input.amount,
        customerId: input.customerId,
        paymentMethod: input.paymentMethod,
        status: "CREATED",
        version: 1
      }
    });

    const event = await tx.eventLog.create({
      data: {
        aggregateId: order.id,
        eventType: "OrderCreated",
        payload: {
          orderId: order.id,
          amount: input.amount,
          customerId: input.customerId,
          paymentMethod: input.paymentMethod
        },
        version: 1,
        idempotencyKey: input.idempotencyKey
      }
    });

    await tx.ledgerEntry.createMany({
      data: [
        {
          orderId: order.id,
          account: "order_balance",
          debit: input.amount,
          credit: null
        },
        {
          orderId: order.id,
          account: "order_pending",
          debit: null,
          credit: input.amount
        }
      ]
    });

    return event;
  });
}

export async function recordPaymentProcessing(input: PaymentProcessingInput) {
  const amount = new Decimal(input.amount);

  if (amount.lte(0)) {
    throw new Error("Amount must be greater than zero");
  }

  const existingEvent = await prisma.eventLog.findUnique({
    where: {
      idempotencyKey: input.idempotencyKey
    }
  });

  if (existingEvent) {
    return existingEvent;
  }

  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: {
        id: input.orderId
      }
    });

    if (!order) {
      throw new Error("Order not found");
    }

    if (order.status !== "CREATED") {
      throw new Error("Invalid transition: order is not ready for payment");
    }

    if (!new Decimal(order.amount.toString()).equals(amount)) {
      throw new Error("Payment amount must match order amount");
    }

    const nextVersion = order.version + 1;
    const updated = await tx.order.updateMany({
      where: {
        id: order.id,
        version: order.version,
        status: "CREATED"
      },
      data: {
        version: nextVersion
      }
    });

    if (updated.count !== 1) {
      throw new Error("VersionConflict");
    }

    return tx.eventLog.create({
      data: {
        aggregateId: order.id,
        eventType: "PaymentProcessing",
        payload: {
          orderId: order.id,
          amount: toMoney(amount)
        },
        version: nextVersion,
        idempotencyKey: input.idempotencyKey
      }
    });
  });
}

export async function recordPayment(input: RecordPaymentInput) {
  const amount = new Decimal(input.amount);

  if (amount.lte(0)) {
    throw new Error("Amount must be greater than zero");
  }

  const existingEvent = await prisma.eventLog.findUnique({
    where: {
      idempotencyKey: input.idempotencyKey
    }
  });

  if (existingEvent) {
    return existingEvent;
  }

  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: {
        id: input.orderId
      }
    });

    if (!order) {
      throw new Error("Order not found");
    }

    if (order.status !== "CREATED") {
      throw new Error("Invalid transition: order is not ready for payment");
    }

    if (!new Decimal(order.amount.toString()).equals(amount)) {
      throw new Error("Payment amount must match order amount");
    }

    const nextVersion = order.version + 1;
    const updated = await tx.order.updateMany({
      where: {
        id: order.id,
        version: order.version,
        status: "CREATED"
      },
      data: {
        status: "PAID",
        version: nextVersion,
        stripeChargeId: input.stripeChargeId
      }
    });

    if (updated.count !== 1) {
      throw new Error("VersionConflict");
    }

    const event = await tx.eventLog.create({
      data: {
        aggregateId: order.id,
        eventType: "PaymentConfirmed",
        payload: {
          orderId: order.id,
          amount: toMoney(amount),
          stripeChargeId: input.stripeChargeId
        },
        version: nextVersion,
        idempotencyKey: input.idempotencyKey
      }
    });

    await tx.ledgerEntry.createMany({
      data: [
        {
          orderId: order.id,
          account: "payment_received",
          debit: toMoney(amount),
          credit: null
        },
        {
          orderId: order.id,
          account: "order_balance",
          debit: null,
          credit: toMoney(amount)
        }
      ]
    });

    return event;
  });
}

export async function recordPaymentFailure(input: PaymentFailureInput) {
  const amount = new Decimal(input.amount);

  const existingEvent = await prisma.eventLog.findUnique({
    where: {
      idempotencyKey: input.idempotencyKey
    }
  });

  if (existingEvent) {
    return existingEvent;
  }

  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: {
        id: input.orderId
      }
    });

    if (!order) {
      throw new Error("Order not found");
    }

    if (order.status !== "CREATED") {
      throw new Error("Invalid transition: payment failure requires a payable order");
    }

    const nextVersion = order.version + 1;
    const updated = await tx.order.updateMany({
      where: {
        id: order.id,
        version: order.version,
        status: "CREATED"
      },
      data: {
        status: "FAILED",
        version: nextVersion
      }
    });

    if (updated.count !== 1) {
      throw new Error("VersionConflict");
    }

    return tx.eventLog.create({
      data: {
        aggregateId: order.id,
        eventType: "PaymentFailed",
        payload: {
          orderId: order.id,
          amount: toMoney(amount),
          reason: input.reason
        },
        version: nextVersion,
        idempotencyKey: input.idempotencyKey
      }
    });
  });
}

export async function calculateFees(input: CalculateFeesInput) {
  const existingEvent = await prisma.eventLog.findUnique({
    where: {
      idempotencyKey: input.idempotencyKey
    }
  });

  if (existingEvent) {
    return existingEvent;
  }

  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: {
        id: input.orderId
      }
    });

    if (!order) {
      throw new Error("Order not found");
    }

    if (order.status !== "PAID") {
      throw new Error("Invalid transition: fees require a paid order");
    }

    const fee = new Decimal(order.amount.toString()).mul(FEE_RATE);
    const nextVersion = order.version + 1;
    const updated = await tx.order.updateMany({
      where: {
        id: order.id,
        version: order.version,
        status: "PAID"
      },
      data: {
        status: "FEE_CALCULATED",
        version: nextVersion
      }
    });

    if (updated.count !== 1) {
      throw new Error("VersionConflict");
    }

    const event = await tx.eventLog.create({
      data: {
        aggregateId: order.id,
        eventType: "FeeCalculated",
        payload: {
          orderId: order.id,
          amount: toMoney(order.amount.toString()),
          fee: toMoney(fee)
        },
        version: nextVersion,
        idempotencyKey: input.idempotencyKey
      }
    });

    await tx.ledgerEntry.createMany({
      data: [
        {
          orderId: order.id,
          account: "fees_owed",
          debit: toMoney(fee),
          credit: null
        },
        {
          orderId: order.id,
          account: "payment_received",
          debit: null,
          credit: toMoney(fee)
        }
      ]
    });

    return event;
  });
}

export async function refundPayment(input: OrderMutationInput) {
  const existingEvent = await prisma.eventLog.findUnique({
    where: {
      idempotencyKey: input.idempotencyKey
    }
  });

  if (existingEvent) {
    return existingEvent;
  }

  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: {
        id: input.orderId
      }
    });

    if (!order) {
      throw new Error("Order not found");
    }

    if (!["PAID", "FEE_CALCULATED"].includes(order.status)) {
      throw new Error("Invalid transition: refund requires a paid unsettled order");
    }

    const amount = new Decimal(order.amount.toString());
    const fee = amount.mul(FEE_RATE);
    const nextVersion = order.version + 1;
    const updated = await tx.order.updateMany({
      where: {
        id: order.id,
        version: order.version,
        status: order.status
      },
      data: {
        status: "REFUNDED",
        version: nextVersion
      }
    });

    if (updated.count !== 1) {
      throw new Error("VersionConflict");
    }

    const event = await tx.eventLog.create({
      data: {
        aggregateId: order.id,
        eventType: "PaymentRefunded",
        payload: {
          orderId: order.id,
          amount: toMoney(amount)
        },
        version: nextVersion,
        idempotencyKey: input.idempotencyKey
      }
    });

    const ledgerEntries: Prisma.LedgerEntryCreateManyInput[] = [
      {
        orderId: order.id,
        account: LedgerAccount.customer_refund,
        debit: toMoney(amount),
        credit: null
      },
      {
        orderId: order.id,
        account: LedgerAccount.payment_received,
        debit: null,
        credit: toMoney(amount)
      }
    ];

    if (order.status === "FEE_CALCULATED") {
      ledgerEntries.push(
        {
          orderId: order.id,
          account: LedgerAccount.payment_received,
          debit: toMoney(fee),
          credit: null
        },
        {
          orderId: order.id,
          account: LedgerAccount.fees_owed,
          debit: null,
          credit: toMoney(fee)
        }
      );
    }

    await tx.ledgerEntry.createMany({
      data: ledgerEntries
    });

    return event;
  });
}

export async function shipOrder(input: OrderMutationInput) {
  return recordOrderStatusEvent({
    ...input,
    expectedStatuses: ["FEE_CALCULATED"],
    nextStatus: "SHIPPED",
    eventType: "OrderShipped",
    errorMessage: "Invalid transition: shipping requires calculated fees"
  });
}

export async function deliverOrder(input: OrderMutationInput) {
  return recordOrderStatusEvent({
    ...input,
    expectedStatuses: ["SHIPPED"],
    nextStatus: "DELIVERED",
    eventType: "OrderDelivered",
    errorMessage: "Invalid transition: delivery requires a shipped order"
  });
}

async function recordOrderStatusEvent(input: OrderMutationInput & {
  expectedStatuses: string[];
  nextStatus: "SHIPPED" | "DELIVERED";
  eventType: "OrderShipped" | "OrderDelivered";
  errorMessage: string;
}) {
  const existingEvent = await prisma.eventLog.findUnique({
    where: {
      idempotencyKey: input.idempotencyKey
    }
  });

  if (existingEvent) {
    return existingEvent;
  }

  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: {
        id: input.orderId
      }
    });

    if (!order) {
      throw new Error("Order not found");
    }

    if (!input.expectedStatuses.includes(order.status)) {
      throw new Error(input.errorMessage);
    }

    const nextVersion = order.version + 1;
    const updated = await tx.order.updateMany({
      where: {
        id: order.id,
        version: order.version,
        status: order.status
      },
      data: {
        status: input.nextStatus,
        version: nextVersion
      }
    });

    if (updated.count !== 1) {
      throw new Error("VersionConflict");
    }

    return tx.eventLog.create({
      data: {
        aggregateId: order.id,
        eventType: input.eventType,
        payload: {
          orderId: order.id
        },
        version: nextVersion,
        idempotencyKey: input.idempotencyKey
      }
    });
  });
}

export async function dailySettlement(input: DailySettlementInput) {
  const { settlementDate, nextSettlementDate } = parseSettlementWindow(
    input.settlementDate
  );

  const existingSettlement = await prisma.settlement.findUnique({
    where: {
      idempotencyKey: input.idempotencyKey
    }
  });

  if (existingSettlement) {
    return existingSettlement;
  }

  const existingSettlementForDate = await prisma.settlement.findUnique({
    where: {
      settlementDate
    }
  });

  if (existingSettlementForDate) {
    return existingSettlementForDate;
  }

  try {
    return await prisma.$transaction(async (tx) => {
    const orders = await tx.order.findMany({
      where: {
        status: {
          in: ["FEE_CALCULATED", "SHIPPED", "DELIVERED"]
        },
        createdAt: {
          gte: settlementDate,
          lt: nextSettlementDate
        }
      },
      orderBy: {
        createdAt: "asc"
      }
    });

    const totalPayout = orders.reduce((sum, order) => {
      const amount = new Decimal(order.amount.toString());
      return sum.plus(amount.minus(amount.mul(FEE_RATE)));
    }, new Decimal(0));

    const settlement = await tx.settlement.create({
      data: {
        settlementDate,
        amount: toMoney(totalPayout),
        idempotencyKey: input.idempotencyKey
      }
    });

    for (const [index, order] of orders.entries()) {
      const amount = new Decimal(order.amount.toString());
      const payout = amount.minus(amount.mul(FEE_RATE));
      const nextVersion = order.version + 1;
      const eventIdempotencyKey =
        index === 0 ? input.idempotencyKey : `${input.idempotencyKey}:${order.id}`;

      await tx.eventLog.create({
        data: {
          aggregateId: order.id,
          eventType: "SettlementProcessed",
          payload: {
            orderId: order.id,
            settlementId: settlement.id,
            payout: toMoney(payout)
          },
          version: nextVersion,
          idempotencyKey: eventIdempotencyKey
        }
      });

      await tx.ledgerEntry.createMany({
        data: [
          {
            orderId: order.id,
            account: "seller_payout",
            debit: toMoney(payout),
            credit: null
          },
          {
            orderId: order.id,
            account: "payment_received",
            debit: null,
            credit: toMoney(payout)
          }
        ]
      });

      await tx.order.update({
        where: {
          id: order.id
        },
        data: {
          status: "SETTLED",
          version: nextVersion
        }
      });
    }

    return settlement;
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const settlement = await prisma.settlement.findUnique({
        where: {
          settlementDate
        }
      });

      if (settlement) {
        return settlement;
      }
    }

    throw error;
  }
}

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
