# Concurrency

The backend uses idempotency keys, unique constraints, database transactions, and
optimistic concurrency on `Order.version` to protect financial mutations.

## Order Mutations

Payment, fee, refund, shipping, and delivery transitions read the current order,
calculate the next version, then update the order with guarded `updateMany`
conditions:

- expected `id`
- expected `version`
- expected `status`

If another request already changed the order, the guarded update affects zero
rows and the service returns `VersionConflict` or rejects the stale transition.
This prevents competing requests from appending duplicate events for the same
state change.

Every mutation also checks `EventLog.idempotencyKey` first. A repeated request
with the same key returns the existing event. A different key racing against the
same order still needs to pass the guarded version and status checks, so only one
valid transition wins.

## Payment Flow

The payment route records:

```txt
PaymentProcessing
PaymentConfirmed
```

If the mock processor declines the card, the route records:

```txt
PaymentProcessing
PaymentFailed
```

Concurrent payment tests verify that one competing payment succeeds and the
other is rejected without creating duplicate `PaymentConfirmed` events.

## Settlement

Settlement has two idempotency layers:

- `idempotencyKey` prevents duplicate retries of the same request.
- unique `settlementDate` prevents duplicate settlement records for the same UTC
  day.

Settlement uses a per-day UTC window based on `Order.createdAt` and only includes
orders in eligible statuses:

- `FEE_CALCULATED`
- `SHIPPED`
- `DELIVERED`

When two different idempotency keys try to settle the same date concurrently, the
database unique constraint allows one request to create the settlement. The
losing request catches the unique violation and returns the existing settlement.

## Load Coverage

The test suite covers:

- concurrent payment competition
- 100 concurrent order creation requests
- 1,000 order creation requests under batched concurrent load
- settlement same-date concurrency
- settlement per-day windows

## Remaining Work

- Review transaction isolation and connection pool sizing again after production
  deployment.
- Run an external stress test against the deployed backend, not only Fastify
  inject tests.
