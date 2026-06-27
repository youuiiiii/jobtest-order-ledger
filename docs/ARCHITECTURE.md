# Architecture

This project is a monorepo with a Fastify backend, PostgreSQL database, Prisma
ORM, and a Next.js seller dashboard. The backend is organized around financial
events, double-entry ledger rows, state transitions, and idempotent mutations.

## Components

## Backend API

Fastify exposes the current order, ledger, fulfillment, refund, and settlement
workflow:

- `GET /health`
- `POST /orders`
- `POST /orders/:id/pay`
- `POST /orders/:id/fees`
- `POST /orders/:id/refund`
- `POST /orders/:id/ship`
- `POST /orders/:id/deliver`
- `GET /orders/:id`
- `GET /orders/:id/ledger`
- `POST /settle`
- `GET /verify-ledger/:id`

The route layer validates request bodies with Zod, calls domain services, and
returns clear error responses for invalid input, missing orders, invalid state
transitions, and declined mock payments.

## Backend Modules

Order domain logic is split by responsibility:

- `order-create.service.ts` records new orders and initial ledger rows.
- `payment.service.ts` records payment processing, confirmation, and failure.
- `fee.service.ts` calculates platform fees.
- `refund.service.ts` records customer refunds and fee reversals.
- `fulfillment.service.ts` records shipping and delivery state transitions.
- `settlement.service.ts` processes per-day settlement.
- `ledger.service.ts` verifies order ledger balances.
- `money.ts` centralizes Decimal money helpers.
- `order.service.ts` re-exports the public service API used by routes and tests.

## Database

PostgreSQL stores four core tables:

- `Order` as the current order projection
- `EventLog` as the append-only event history
- `LedgerEntry` as the double-entry accounting ledger
- `Settlement` as the daily settlement record

Prisma is used for schema management and database access.

## Event Store

`EventLog` stores immutable business events for each order aggregate. The
implemented events are:

- `OrderCreated`
- `PaymentProcessing`
- `PaymentConfirmed`
- `PaymentFailed`
- `FeeCalculated`
- `OrderShipped`
- `OrderDelivered`
- `PaymentRefunded`
- `SettlementProcessed`

Each event stores:

- `aggregateId`
- `eventType`
- `payload`
- `version`
- `timestamp`
- `idempotencyKey`

The event log is designed so a reviewer can inspect what happened to an order in
sequence. Each order event version is unique per aggregate.

## Ledger

`LedgerEntry` stores double-entry accounting rows. Each financial mutation writes
matching debit and credit rows inside the same database transaction as the event.

Implemented entries:

- Order created: debit `order_balance`, credit `order_pending`
- Payment confirmed: debit `payment_received`, credit `order_balance`
- Fee calculated: debit `fees_owed`, credit `payment_received`
- Payment refunded: debit `customer_refund`, credit `payment_received`
- Fee reversal on refund: debit `payment_received`, credit `fees_owed`
- Settlement processed: debit `seller_payout`, credit `payment_received`

Shipping and delivery are audit/state events only and do not move money.

The database includes a check constraint so a ledger row cannot contain both a
debit and credit, and cannot contain neither.

## Settlement

Settlement is processed per UTC date window. A request for `YYYY-MM-DD` selects
eligible orders with:

```txt
createdAt >= YYYY-MM-DDT00:00:00.000Z
createdAt < next-dayT00:00:00.000Z
```

Eligible statuses are:

- `FEE_CALCULATED`
- `SHIPPED`
- `DELIVERED`

Settlement is idempotent by `idempotencyKey` and protected from same-date races
by the unique `Settlement.settlementDate` constraint. If another request wins the
same-date race, the service returns the existing settlement.

## Frontend

The Next.js dashboard provides:

- order creation
- order loading by ID
- pay, fee, refund, ship, deliver, and settle actions
- order summary cards
- event timeline
- ledger audit trail with running balance
- auto refresh for live monitoring

The frontend is split into smaller components under `apps/frontend/app/components`
with shared API, date, money, and type helpers under `app/lib` and `app/types.ts`.

## Current Gaps

- Production deployment configuration is not complete yet.
- Frontend actions compile and call the backend API, but manual browser QA should
  still be performed before submission.
