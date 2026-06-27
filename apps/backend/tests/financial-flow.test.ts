    import { buildApp } from "../src/app";
    import { prisma } from "../src/db/prisma";
    import {
    calculateFees,
    dailySettlement,
    recordOrder,
    recordPayment,
    verifyLedgerBalance
    } from "../src/modules/orders/order.service";

    jest.setTimeout(30000);

    describe("Financial event store and ledger flow", () => {
    const suffix = Date.now();

    const orderId = `test_order_${suffix}`;
    const orderId2 = `test_order_concurrent_${suffix}`;
    const refundOrderId = `test_order_refund_${suffix}`;
    const shippingOrderId = `test_order_shipping_${suffix}`;
    const declinedOrderId = `test_order_declined_${suffix}`;
    const concurrentPaymentOrderId = `test_order_payment_race_${suffix}`;
    const orderId100 = `test_order_100_${suffix}`;
    const orderId1000 = `test_order_1000_${suffix}`;
    const settlementOrderId = `test_order_settlement_${suffix}`;
    const settlementWindowOrderId = `test_order_settlement_window_${suffix}`;
    const settlementOutsideWindowOrderId = `test_order_settlement_outside_window_${suffix}`;
    const settlementRaceOrderId = `test_order_settlement_race_${suffix}`;

    const orderBody = {
        orderId,
        amount: "100.0000",
        customerId: "cust_test",
        paymentMethod: "card",
        idempotencyKey: `idem_order_${suffix}`
    };

    const app = buildApp();

    beforeAll(async () => {
        await app.ready();
    });

    afterAll(async () => {
        await app.close();
        await prisma.$disconnect();
    });

    test("health route returns ok", async () => {
        const response = await app.inject({
        method: "GET",
        url: "/health"
        });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ status: "ok" });
    });

    test("creates an order and emits OrderCreated event", async () => {
        const response = await app.inject({
        method: "POST",
        url: "/orders",
        payload: orderBody
        });

        expect(response.statusCode).toBe(201);

        const body = response.json();
        expect(body.message).toBeDefined();
        expect(body.event.eventType).toBe("OrderCreated");
        expect(body.event.idempotencyKey).toBe(orderBody.idempotencyKey);
    });

    test("order creation is idempotent", async () => {
        const response = await app.inject({
        method: "POST",
        url: "/orders",
        payload: orderBody
        });

        expect([200, 201]).toContain(response.statusCode);

        const events = await prisma.eventLog.findMany({
        where: {
            aggregateId: orderId,
            eventType: "OrderCreated"
        }
        });

        expect(events.length).toBe(1);
    });

    test("created order has balanced initial ledger", async () => {
        const response = await app.inject({
        method: "GET",
        url: `/verify-ledger/${orderId}`
        });

        expect(response.statusCode).toBe(200);

        const body = response.json();
        expect(body.balanced).toBe(true);
        expect(body.balance).toBe("0.0000");
    });

    test("records payment and emits PaymentConfirmed event", async () => {
        const response = await app.inject({
        method: "POST",
        url: `/orders/${orderId}/pay`,
        payload: {
            amount: "100.0000",
            idempotencyKey: `idem_pay_${suffix}`
        }
        });

        expect(response.statusCode).toBe(200);

        const order = await prisma.order.findUnique({
        where: { id: orderId }
        });

        expect(order?.status).toBe("PAID");
        expect(order?.version).toBe(3);
        expect(order?.stripeChargeId).toBeTruthy();
    });

    test("payment flow records processing before confirmation", async () => {
        const events = await prisma.eventLog.findMany({
        where: {
            aggregateId: orderId
        },
        orderBy: {
            version: "asc"
        }
        });

        expect(events.map((event) => event.eventType)).toEqual([
        "OrderCreated",
        "PaymentProcessing",
        "PaymentConfirmed"
        ]);
    });

    test("payment is idempotent", async () => {
        const response = await app.inject({
        method: "POST",
        url: `/orders/${orderId}/pay`,
        payload: {
            amount: "100.0000",
            idempotencyKey: `idem_pay_${suffix}`
        }
        });

        expect([200, 201]).toContain(response.statusCode);

        const events = await prisma.eventLog.findMany({
        where: {
            aggregateId: orderId,
            eventType: "PaymentConfirmed"
        }
        });

        expect(events.length).toBe(1);
    });

    test("calculates 3 percent fee", async () => {
        const response = await app.inject({
        method: "POST",
        url: `/orders/${orderId}/fees`,
        payload: {
            amount: "100.0000",
            idempotencyKey: `idem_fee_${suffix}`
        }
        });

        expect(response.statusCode).toBe(200);

        const event = await prisma.eventLog.findFirst({
        where: {
            aggregateId: orderId,
            eventType: "FeeCalculated"
        }
        });

        expect(event).toBeTruthy();
        expect((event?.payload as any).fee).toBe("3.0000");
    });

    test("ledger remains balanced after fee calculation", async () => {
        const response = await app.inject({
        method: "GET",
        url: `/verify-ledger/${orderId}`
        });

        expect(response.statusCode).toBe(200);

        const body = response.json();
        expect(body.balanced).toBe(true);
        expect(body.balance).toBe("0.0000");
    });

    test("refund emits PaymentRefunded and keeps ledger balanced", async () => {
        await app.inject({
        method: "POST",
        url: "/orders",
        payload: {
            orderId: refundOrderId,
            amount: "125.0000",
            customerId: "cust_refund",
            paymentMethod: "card",
            idempotencyKey: `idem_refund_order_${suffix}`
        }
        });

        await app.inject({
        method: "POST",
        url: `/orders/${refundOrderId}/pay`,
        payload: {
            amount: "125.0000",
            idempotencyKey: `idem_refund_pay_${suffix}`
        }
        });

        const response = await app.inject({
        method: "POST",
        url: `/orders/${refundOrderId}/refund`,
        payload: {
            idempotencyKey: `idem_refund_${suffix}`
        }
        });

        expect(response.statusCode).toBe(200);

        const order = await prisma.order.findUnique({
        where: { id: refundOrderId }
        });
        expect(order?.status).toBe("REFUNDED");

        const event = await prisma.eventLog.findFirst({
        where: {
            aggregateId: refundOrderId,
            eventType: "PaymentRefunded"
        }
        });
        expect(event).toBeTruthy();

        const verify = await app.inject({
        method: "GET",
        url: `/verify-ledger/${refundOrderId}`
        });
        expect(verify.json().balanced).toBe(true);
    });

    test("failed mock payment emits PaymentFailed", async () => {
        await app.inject({
        method: "POST",
        url: "/orders",
        payload: {
            orderId: declinedOrderId,
            amount: "55.0000",
            customerId: "cust_declined",
            paymentMethod: "card",
            idempotencyKey: `idem_declined_order_${suffix}`
        }
        });

        const response = await app.inject({
        method: "POST",
        url: `/orders/${declinedOrderId}/pay`,
        payload: {
            amount: "55.0000",
            idempotencyKey: `idem_declined_pay_${suffix}`
        }
        });

        expect(response.statusCode).toBe(402);

        const order = await prisma.order.findUnique({
        where: { id: declinedOrderId }
        });
        expect(order?.status).toBe("FAILED");

        const events = await prisma.eventLog.findMany({
        where: {
            aggregateId: declinedOrderId
        },
        orderBy: {
            version: "asc"
        }
        });

        expect(events.map((event) => event.eventType)).toEqual([
        "OrderCreated",
        "PaymentProcessing",
        "PaymentFailed"
        ]);
    });

    test("shipping and delivery transitions append audit events", async () => {
        await app.inject({
        method: "POST",
        url: "/orders",
        payload: {
            orderId: shippingOrderId,
            amount: "77.0000",
            customerId: "cust_shipping",
            paymentMethod: "card",
            idempotencyKey: `idem_shipping_order_${suffix}`
        }
        });

        await app.inject({
        method: "POST",
        url: `/orders/${shippingOrderId}/pay`,
        payload: {
            amount: "77.0000",
            idempotencyKey: `idem_shipping_pay_${suffix}`
        }
        });

        await app.inject({
        method: "POST",
        url: `/orders/${shippingOrderId}/fees`,
        payload: {
            idempotencyKey: `idem_shipping_fee_${suffix}`
        }
        });

        const ship = await app.inject({
        method: "POST",
        url: `/orders/${shippingOrderId}/ship`,
        payload: {
            idempotencyKey: `idem_shipping_ship_${suffix}`
        }
        });
        expect(ship.statusCode).toBe(200);

        const deliver = await app.inject({
        method: "POST",
        url: `/orders/${shippingOrderId}/deliver`,
        payload: {
            idempotencyKey: `idem_shipping_deliver_${suffix}`
        }
        });
        expect(deliver.statusCode).toBe(200);

        const order = await prisma.order.findUnique({
        where: { id: shippingOrderId }
        });
        expect(order?.status).toBe("DELIVERED");

        const events = await prisma.eventLog.findMany({
        where: {
            aggregateId: shippingOrderId
        },
        orderBy: {
            version: "asc"
        }
        });

        expect(events.map((event) => event.eventType)).toEqual([
        "OrderCreated",
        "PaymentProcessing",
        "PaymentConfirmed",
        "FeeCalculated",
        "OrderShipped",
        "OrderDelivered"
        ]);
    });

    test("settlement is idempotent", async () => {
        const year = 2100 + (suffix % 500);
        const month = String((suffix % 12) + 1).padStart(2, "0");
        const day = String((suffix % 27) + 1).padStart(2, "0");
    const settlementDate = `${year}-${month}-${day}`;
    const idempotencyKey = `idem_settlement_${suffix}`;

        await recordOrder({
        orderId: settlementOrderId,
        amount: "80.0000",
        customerId: "cust_settlement",
        paymentMethod: "card",
        idempotencyKey: `idem_settlement_order_${suffix}`
        });

        await recordPayment({
        orderId: settlementOrderId,
        amount: "80.0000",
        stripeChargeId: `ch_settlement_${suffix}`,
        idempotencyKey: `idem_settlement_pay_${suffix}`
        });

        await calculateFees({
        orderId: settlementOrderId,
        idempotencyKey: `idem_settlement_fee_${suffix}`
        });

        await prisma.order.update({
        where: {
            id: settlementOrderId
        },
        data: {
            createdAt: new Date(`${settlementDate}T12:00:00.000Z`)
        }
        });

        const first = await app.inject({
        method: "POST",
        url: "/settle",
        payload: {
            settlementDate,
            idempotencyKey
        }
        });

        expect([200, 201]).toContain(first.statusCode);

        const second = await app.inject({
        method: "POST",
        url: "/settle",
        payload: {
            settlementDate,
            idempotencyKey
        }
        });

        expect([200, 201]).toContain(second.statusCode);

        const events = await prisma.eventLog.findMany({
        where: {
            eventType: "SettlementProcessed",
            idempotencyKey
        }
        });

        expect(events.length).toBe(1);
    });

    test("settlement only processes eligible orders from the requested day", async () => {
        const settlementDate = `${2600 + (suffix % 300)}-04-12`;
        const nextDate = `${2600 + (suffix % 300)}-04-13`;

        for (const [targetOrderId, createdAt] of [
        [settlementWindowOrderId, `${settlementDate}T08:00:00.000Z`],
        [settlementOutsideWindowOrderId, `${nextDate}T08:00:00.000Z`]
        ] as const) {
        await recordOrder({
            orderId: targetOrderId,
            amount: "60.0000",
            customerId: `cust_${targetOrderId}`,
            paymentMethod: "card",
            idempotencyKey: `idem_${targetOrderId}_order`
        });

        await recordPayment({
            orderId: targetOrderId,
            amount: "60.0000",
            stripeChargeId: `ch_${targetOrderId}`,
            idempotencyKey: `idem_${targetOrderId}_pay`
        });

        await calculateFees({
            orderId: targetOrderId,
            idempotencyKey: `idem_${targetOrderId}_fee`
        });

        await prisma.order.update({
            where: {
            id: targetOrderId
            },
            data: {
            createdAt: new Date(createdAt)
            }
        });
        }

        const settlement = await dailySettlement({
        settlementDate,
        idempotencyKey: `idem_settlement_window_${suffix}`
        });

        expect(settlement.amount.toString()).toBe("58.2");

        const settledOrder = await prisma.order.findUnique({
        where: {
            id: settlementWindowOrderId
        }
        });
        const outsideOrder = await prisma.order.findUnique({
        where: {
            id: settlementOutsideWindowOrderId
        }
        });

        expect(settledOrder?.status).toBe("SETTLED");
        expect(outsideOrder?.status).toBe("FEE_CALCULATED");

        const outsideSettlementEvent = await prisma.eventLog.findFirst({
        where: {
            aggregateId: settlementOutsideWindowOrderId,
            eventType: "SettlementProcessed"
        }
        });

        expect(outsideSettlementEvent).toBeNull();
    });

    test("concurrent settlements for the same day create one settlement record", async () => {
        const settlementDate = `${2700 + (suffix % 200)}-05-16`;

        await recordOrder({
        orderId: settlementRaceOrderId,
        amount: "40.0000",
        customerId: "cust_settlement_race",
        paymentMethod: "card",
        idempotencyKey: `idem_settlement_race_order_${suffix}`
        });

        await recordPayment({
        orderId: settlementRaceOrderId,
        amount: "40.0000",
        stripeChargeId: `ch_settlement_race_${suffix}`,
        idempotencyKey: `idem_settlement_race_pay_${suffix}`
        });

        await calculateFees({
        orderId: settlementRaceOrderId,
        idempotencyKey: `idem_settlement_race_fee_${suffix}`
        });

        await prisma.order.update({
        where: {
            id: settlementRaceOrderId
        },
        data: {
            createdAt: new Date(`${settlementDate}T10:00:00.000Z`)
        }
        });

        const results = await Promise.allSettled([
        dailySettlement({
            settlementDate,
            idempotencyKey: `idem_settlement_race_a_${suffix}`
        }),
        dailySettlement({
            settlementDate,
            idempotencyKey: `idem_settlement_race_b_${suffix}`
        })
        ]);

        expect(results.every((result) => result.status === "fulfilled")).toBe(true);

        const settlements = await prisma.settlement.findMany({
        where: {
            settlementDate: new Date(`${settlementDate}T00:00:00.000Z`)
        }
        });
        const events = await prisma.eventLog.findMany({
        where: {
            aggregateId: settlementRaceOrderId,
            eventType: "SettlementProcessed"
        }
        });

        expect(settlements.length).toBe(1);
        expect(events.length).toBe(1);
    });

    test("prevents duplicate payment with a new idempotency key", async () => {
        const response = await app.inject({
        method: "POST",
        url: `/orders/${orderId}/pay`,
        payload: {
            amount: "100.0000",
            idempotencyKey: `idem_pay_duplicate_${suffix}`
        }
        });

        expect(response.statusCode).toBeGreaterThanOrEqual(400);
    });

    test("concurrent recordPayment calls allow one success and reject the competing payment", async () => {
        await recordOrder({
        orderId: concurrentPaymentOrderId,
        amount: "42.0000",
        customerId: "cust_payment_race",
        paymentMethod: "card",
        idempotencyKey: `idem_payment_race_order_${suffix}`
        });

        const results = await Promise.allSettled([
        recordPayment({
            orderId: concurrentPaymentOrderId,
            amount: "42.0000",
            stripeChargeId: `ch_race_a_${suffix}`,
            idempotencyKey: `idem_payment_race_a_${suffix}`
        }),
        recordPayment({
            orderId: concurrentPaymentOrderId,
            amount: "42.0000",
            stripeChargeId: `ch_race_b_${suffix}`,
            idempotencyKey: `idem_payment_race_b_${suffix}`
        })
        ]);

        const fulfilled = results.filter((result) => result.status === "fulfilled");
        const rejected = results.filter((result) => result.status === "rejected");

        expect(fulfilled.length).toBe(1);
        expect(rejected.length).toBe(1);
        expect(["VersionConflict", "Invalid transition: order is not ready for payment"]).toContain(
        (rejected[0] as PromiseRejectedResult).reason.message
        );

        const paymentEvents = await prisma.eventLog.findMany({
        where: {
            aggregateId: concurrentPaymentOrderId,
            eventType: "PaymentConfirmed"
        }
        });

        expect(paymentEvents.length).toBe(1);

        const verify = await verifyLedgerBalance(concurrentPaymentOrderId);
        expect(verify).toEqual({
        orderId: concurrentPaymentOrderId,
        balanced: true,
        balance: "0.0000"
        });
    });

    test.each([
        {
        amount: "1.0000",
        expectedFee: "0.0300"
        },
        {
        amount: "999999.9900",
        expectedFee: "29999.9997"
        },
        {
        amount: "10.0000",
        expectedFee: "0.3000"
        }
    ])("calculates exact 3 percent fee for $amount", async ({ amount, expectedFee }) => {
        const precisionOrderId = `test_order_precision_${amount.replace(".", "_")}_${suffix}`;

        await recordOrder({
        orderId: precisionOrderId,
        amount,
        customerId: `cust_precision_${amount}`,
        paymentMethod: "card",
        idempotencyKey: `idem_precision_order_${amount}_${suffix}`
        });

        await recordPayment({
        orderId: precisionOrderId,
        amount,
        stripeChargeId: `ch_precision_${amount}_${suffix}`,
        idempotencyKey: `idem_precision_pay_${amount}_${suffix}`
        });

        const event = await calculateFees({
        orderId: precisionOrderId,
        idempotencyKey: `idem_precision_fee_${amount}_${suffix}`
        });

        expect((event.payload as any).amount).toBe(amount);
        expect((event.payload as any).fee).toBe(expectedFee);

        const ledger = await prisma.ledgerEntry.findMany({
        where: {
            orderId: precisionOrderId
        }
        });

        for (const entry of ledger) {
        expect(entry.debit?.toString().split(".")[1]?.length ?? 0).toBeLessThanOrEqual(4);
        expect(entry.credit?.toString().split(".")[1]?.length ?? 0).toBeLessThanOrEqual(4);
        }

        const verify = await verifyLedgerBalance(precisionOrderId);
        expect(verify.balanced).toBe(true);
        expect(verify.balance).toBe("0.0000");
    });

    test("handles concurrent order creation", async () => {
        const requests = Array.from({ length: 100 }).map((_, index) => {
        return app.inject({
            method: "POST",
            url: "/orders",
            payload: {
            orderId: `${orderId100}_${index}`,
            amount: "10.0000",
            customerId: `cust_concurrent_${index}`,
            paymentMethod: "card",
            idempotencyKey: `idem_order_100_${suffix}_${index}`
            }
        });
    });

        const responses = await Promise.all(requests);

        expect(responses.every((response) => response.statusCode === 201)).toBe(true);

        const count = await prisma.order.count({
        where: {
            id: {
            startsWith: orderId100
            }
        }
        });

        expect(count).toBe(100);
    });

    test("records 1000 orders within 10 seconds under batched concurrent load", async () => {
        const startedAt = Date.now();
        const responses = [];

        for (let batchStart = 0; batchStart < 1000; batchStart += 100) {
        const batch = await Promise.all(
            Array.from({ length: 100 }).map((_, batchIndex) => {
            const index = batchStart + batchIndex;
            return app.inject({
            method: "POST",
            url: "/orders",
            payload: {
                orderId: `${orderId1000}_${index}`,
                amount: "1.0000",
                customerId: `cust_load_${index}`,
                paymentMethod: "card",
                idempotencyKey: `idem_order_1000_${suffix}_${index}`
            }
            });
            })
        );

        responses.push(...batch);
        }

        const elapsedMs = Date.now() - startedAt;

        expect(responses.every((response) => response.statusCode === 201)).toBe(true);
        expect(elapsedMs).toBeLessThanOrEqual(10000);

        const [orderCount, eventCount, ledgerCount] = await Promise.all([
        prisma.order.count({
            where: {
            id: {
                startsWith: orderId1000
            }
            }
        }),
        prisma.eventLog.count({
            where: {
            aggregateId: {
                startsWith: orderId1000
            },
            eventType: "OrderCreated"
            }
        }),
        prisma.ledgerEntry.count({
            where: {
            orderId: {
                startsWith: orderId1000
            }
            }
        })
        ]);

        expect(orderCount).toBe(1000);
        expect(eventCount).toBe(1000);
        expect(ledgerCount).toBe(2000);
    });
});
