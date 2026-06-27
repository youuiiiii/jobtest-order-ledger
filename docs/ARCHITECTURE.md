# Architecture

This project is a monorepo with a Fastify backend, PostgreSQL database, Prisma
ORM, and a Next.js dashboard. The current implementation focuses on the
financial backend foundation first, with an initial static frontend dashboard.

## Components

## Backend API

Fastify exposes the current order and ledger workflow:

- `GET /health`
- `POST /orders`
- `POST /orders/:id/pay`
- `POST /orders/:id/fees`
- `GET /orders/:id`
- `GET /orders/:id/ledger`
- `POST /settle`
- `GET /verify-ledger/:id`

The route layer validates request bodies with Zod, calls the financial service,
and returns clear error responses for invalid input, invalid state transitions,
and missing orders.

## Database

PostgreSQL stores four core tables:

- `Order` as the current order projection
- `EventLog` as the append-only event history
- `LedgerEntry` as the double-entry accounting ledger
- `Settlement` as the daily settlement record

Prisma is used for schema management and database access.

## Event Store

`EventLog` stores immutable business events for each order aggregate. The
currently implemented events are:

- `OrderCreated`
- `PaymentConfirmed`
- `FeeCalculated`
- `SettlementProcessed`

Each event stores:

- `aggregateId`
- `eventType`
- `payload`
- `version`
- `timestamp`
- `idempotencyKey`

The event log is designed so a reviewer can inspect what happened to an order in
sequence. Replay support is not implemented yet, but the schema keeps enough
information to support it later.

## Ledger

`LedgerEntry` stores double-entry accounting rows. Each financial mutation writes
matching debit and credit rows inside the same database transaction as the event.

Implemented entries:

- Order created: debit `order_balance`, credit `order_pending`
- Payment confirmed: debit `payment_received`, credit `order_balance`
- Fee calculated: debit `fees_owed`, credit `payment_received`
- Settlement processed: debit `seller_payout`, credit `payment_received`

The database includes a check constraint so a ledger row cannot contain both a
debit and credit, and cannot contain neither.

## Frontend

The current Next.js dashboard is an initial static UI for:

- order status
- payment summary
- fee and payout values
- ledger audit trail

The frontend does not call the backend API yet. The next frontend step is to add
API fetching, loading states, error states, and forms for order/payment actions.

## Current Gaps

- Refund, shipping, and delivery flows are not implemented yet.
- The dashboard is still static.
- Database-backed integration tests still need to cover idempotency,
  concurrency, decimal precision, settlement, and ledger balance behavior.
- Deployment configuration is not complete yet.
