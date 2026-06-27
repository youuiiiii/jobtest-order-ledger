    import { buildApp } from "../src/app";
    import { prisma } from "../src/db/prisma";

    describe("Financial event store and ledger flow", () => {
    const suffix = Date.now();

    const orderId = `test_order_${suffix}`;
    const orderId2 = `test_order_concurrent_${suffix}`;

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
        expect(order?.version).toBe(2);
        expect(order?.stripeChargeId).toBeTruthy();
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

    test("settlement is idempotent", async () => {
        const day = String((suffix % 27) + 1).padStart(2, "0");
    const settlementDate = `2099-12-${day}`;
    const idempotencyKey = `idem_settlement_${suffix}`;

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

    test("handles concurrent order creation", async () => {
        const requests = Array.from({ length: 20 }).map((_, index) => {
        return app.inject({
            method: "POST",
            url: "/orders",
            payload: {
            orderId: `${orderId2}_${index}`,
            amount: "10.0000",
            customerId: `cust_concurrent_${index}`,
            paymentMethod: "card",
            idempotencyKey: `idem_order_concurrent_${suffix}_${index}`
            }
        });
    });

        const responses = await Promise.all(requests);

        expect(responses.every((response) => response.statusCode === 201)).toBe(true);

        const count = await prisma.order.count({
        where: {
            id: {
            startsWith: orderId2
            }
        }
        });

        expect(count).toBe(20);
    });
});