# Ent-JFE-20/05/26 - Financial Event Store and Ledger System

A fullstack financial order system built for the Junior Fullstack Engineer technical test.
The system records immutable financial events, maintains a double-entry ledger, processes mock payments, calculates platform fees, handles refunds, supports fulfillment events, performs per-day settlement, and provides a seller dashboard for order and ledger monitoring.

## Tech Stack

### Backend

* Fastify
* TypeScript
* Prisma ORM
* PostgreSQL
* Jest

### Frontend

* Next.js
* TypeScript
* Tailwind CSS

### Infrastructure

* Docker Compose for local PostgreSQL
* Prisma migrations for database schema

## Main Features

* Immutable event store using `EventLog`
* Double-entry accounting using `LedgerEntry`
* Decimal-based money handling with `Decimal(18,4)`
* Idempotency key enforcement for financial mutations
* Mock Stripe payment processor
* Payment processing, confirmation, and failure events
* 3% platform fee calculation
* Refund accounting
* Shipping and delivery audit events
* Per-day settlement processing
* Settlement idempotency and same-date race handling
* Ledger balance verification
* Interactive seller dashboard with live backend data
* Backend unit/integration/load-oriented tests

## Project Structure

```txt
.
|-- apps
|   |-- backend
|   |   |-- prisma
|   |   |-- src
|   |   `-- tests
|   `-- frontend
|       `-- app
|-- docs
|   |-- ARCHITECTURE.md
|   |-- CONCURRENCY.md
|   |-- FINANCIAL_RULES.md
|   `-- CODE_REVIEW.md
|-- docker-compose.yml
`-- README.md
```

## Architecture Diagram

```mermaid
flowchart LR
  User[Seller / Finance Operator] --> Frontend[Next.js Seller Dashboard - Vercel]
  Frontend --> Backend[Fastify Backend API - Render]
  Backend --> Prisma[Prisma ORM]
  Prisma --> Database[(Supabase PostgreSQL)]

  Backend --> EventLog[EventLog - Immutable Events]
  Backend --> Ledger[LedgerEntry - Double-Entry Ledger]
  Backend --> StripeMock[Mock Stripe Payment Processor]

  EventLog --> Audit[Audit Trail]
  Ledger --> Balance[Ledger Balance Verification]
```

The frontend communicates only with the backend API. The backend owns all financial logic, including event recording, ledger writing, idempotency handling, refund processing, fulfillment transitions, and daily settlement. Prisma is used as the database access layer for Supabase PostgreSQL.


## Financial Flow

The main successful order flow is:

```txt
OrderCreated
-> PaymentProcessing
-> PaymentConfirmed
-> FeeCalculated
-> OrderShipped
-> OrderDelivered
-> SettlementProcessed
```

Failure/refund branches are also supported:

```txt
PaymentProcessing -> PaymentFailed
PaymentConfirmed  -> PaymentRefunded
FeeCalculated     -> PaymentRefunded
```

Each financial mutation writes an event to the event store and creates balanced ledger entries when money moves.

## Ledger Rules

The system follows double-entry accounting.

For every financial operation:

```txt
total debit = total credit
```

Each ledger entry may contain either a debit or a credit value, but not both.

Example for a 100.0000 order:

```txt
OrderCreated:
Debit  order_balance    100.0000
Credit order_pending    100.0000

PaymentConfirmed:
Debit  payment_received 100.0000
Credit order_balance    100.0000

FeeCalculated:
Debit  fees_owed          3.0000
Credit payment_received   3.0000

SettlementProcessed:
Debit  seller_payout     97.0000
Credit payment_received  97.0000
```

Refund after payment:

```txt
PaymentRefunded:
Debit  customer_refund   100.0000
Credit payment_received  100.0000
```

Refund after fee calculation also reverses the fee:

```txt
PaymentRefunded:
Debit  customer_refund   100.0000
Credit payment_received  100.0000
Debit  payment_received    3.0000
Credit fees_owed           3.0000
```

## API Endpoints

### Health Check

```txt
GET /health
```

### Create Order

```txt
POST /orders
```

Example body:

```json
{
  "orderId": "ord_001",
  "amount": "100.0000",
  "customerId": "cust_001",
  "paymentMethod": "card",
  "idempotencyKey": "idem_order_001"
}
```

### Pay Order

```txt
POST /orders/:id/pay
```

Example body:

```json
{
  "amount": "100.0000",
  "idempotencyKey": "idem_pay_001"
}
```

The payment route records `PaymentProcessing` before calling the Stripe mock. A successful mock charge records `PaymentConfirmed`; a declined mock card records `PaymentFailed`.

### Calculate Fee

```txt
POST /orders/:id/fees
```

Example body:

```json
{
  "idempotencyKey": "idem_fee_001"
}
```

### Refund Order

```txt
POST /orders/:id/refund
```

Example body:

```json
{
  "idempotencyKey": "idem_refund_001"
}
```

### Ship Order

```txt
POST /orders/:id/ship
```

Example body:

```json
{
  "idempotencyKey": "idem_ship_001"
}
```

### Deliver Order

```txt
POST /orders/:id/deliver
```

Example body:

```json
{
  "idempotencyKey": "idem_deliver_001"
}
```

### Get Order

```txt
GET /orders/:id
```

### Get Order Ledger

```txt
GET /orders/:id/ledger
```

### Process Settlement

```txt
POST /settle
```

Example body:

```json
{
  "settlementDate": "2026-06-27",
  "idempotencyKey": "idem_settle_2026_06_27"
}
```

Settlement uses a UTC day window: orders with `createdAt >= settlementDateT00:00:00.000Z` and `< next day` are eligible. Same-date settlement requests are protected by the unique `settlementDate` constraint.

### Verify Ledger Balance

```txt
GET /verify-ledger/:id
```

Example response:

```json
{
  "orderId": "ord_001",
  "balanced": true,
  "balance": "0.0000"
}
```

## Local Setup

### 1. Clone Repository

```bash
git clone <repository-url>
cd Entropi
```

### 2. Start PostgreSQL

```bash
docker compose up -d postgres
```

### 3. Configure Backend Environment

Create `apps/backend/.env`:

```env
DATABASE_URL="postgresql://entropi:entropi@localhost:5432/ent_jfe?schema=public"
PORT=4000
CORS_ORIGIN="http://localhost:3000"
```

### 4. Run Backend

```bash
cd apps/backend
npm install
npx prisma generate
npx prisma migrate dev
npm run dev
```

Backend runs on:

```txt
http://localhost:4000
```

### 5. Configure Frontend Environment

Create `apps/frontend/.env.local`:

```env
NEXT_PUBLIC_API_BASE_URL=http://localhost:4000
```

### 6. Run Frontend

```bash
cd apps/frontend
npm install
npm run dev
```

Frontend runs on:

```txt
http://localhost:3000
```

## Testing

Run backend tests:

```bash
cd apps/backend
npm test
```

The test suite covers:

* health route
* order creation and idempotent retries
* payment processing, confirmation, failure, and idempotency
* fee calculation and decimal precision edge cases
* refund accounting
* shipping and delivery transitions
* ledger balance verification
* settlement idempotency, per-day windows, and same-date concurrency
* duplicate payment prevention
* 100 concurrent order creation
* 1,000 order load scenario under batched concurrent requests

## Build

Build backend:

```bash
cd apps/backend
npm run build
```

Build frontend:

```bash
cd apps/frontend
npm run build
```

## Seller Dashboard

The frontend dashboard displays:

* order status
* payment status
* order amount
* platform fee
* seller payout
* Stripe mock charge ID
* event timeline
* ledger audit trail
* running balance
* ledger balance verification

The dashboard can create orders and trigger pay, fee, refund, ship, deliver, and settle actions against the backend API. It also supports auto refresh for live monitoring.

## Concurrency and Idempotency

All financial mutation endpoints require an `idempotencyKey`.

This prevents duplicate operations when the same request is retried.

Database transactions are used so that event logs, ledger entries, and order updates are written atomically. If one write fails, the whole mutation fails.

Order versioning is used to maintain event ordering and prevent invalid state transitions. Settlement uses both `idempotencyKey` and unique `settlementDate` checks to prevent same-day duplicate settlement records.

## Financial Precision

All money values are stored using Decimal precision.

The system avoids unsafe floating-point arithmetic for financial calculations.

The platform fee is calculated as:

```txt
fee = order amount * 3%
seller payout = order amount - fee
```

## Deployment

Frontend URL:

```txt
https://entropi-jfe-frontend.vercel.app
```

Backend API Base URL:

```txt
https://entropi-jfe-backend.onrender.com
```

Backend Health Check:

```txt
https://entropi-jfe-backend.onrender.com/health
```

Database:

```txt
Supabase PostgreSQL
```

Submission Code:

```txt
Ent-JFE-20/05/26
```


## Additional Documentation

More detailed explanations are available in:

* `docs/ARCHITECTURE.md`
* `docs/CONCURRENCY.md`
* `docs/FINANCIAL_RULES.md`
* `docs/CODE_REVIEW.md`
