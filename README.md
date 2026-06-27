# Ent-JFE-20/05/26 — Financial Event Store and Ledger System

A fullstack financial order system built for the Junior Fullstack Engineer technical test.
The system records immutable financial events, maintains a double-entry ledger, processes mock payments, calculates platform fees, performs settlement, and provides a seller dashboard for order and ledger monitoring.

## Tech Stack

### Backend

* Fastify
* TypeScript
* Prisma ORM
* PostgreSQL
* Jest

### Frontend

* Next.js 14
* TypeScript
* Tailwind CSS

### Infrastructure

* Docker Compose for local PostgreSQL
* Prisma migration for database schema

## Main Features

* Immutable event store using `EventLog`
* Double-entry accounting using `LedgerEntry`
* Decimal-based money handling with `Decimal(18,4)`
* Idempotency key enforcement for financial mutations
* Mock Stripe payment processor
* 3% platform fee calculation
* Daily settlement processing
* Ledger balance verification
* Seller dashboard with live backend data
* Backend unit/integration tests

## Project Structure

```txt
.
├── apps
│   ├── backend
│   │   ├── prisma
│   │   ├── src
│   │   └── tests
│   └── frontend
│       └── app
├── docs
│   ├── ARCHITECTURE.md
│   ├── CONCURRENCY.md
│   ├── FINANCIAL_RULES.md
│   └── CODE_REVIEW.md
├── docker-compose.yml
└── README.md
```

## Financial Flow

The main order flow is:

```txt
OrderCreated
→ PaymentConfirmed
→ FeeCalculated
→ SettlementProcessed
```

Each mutation writes an event to the event store and creates balanced ledger entries.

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
Debit  order_balance   100.0000
Credit order_pending   100.0000

PaymentConfirmed:
Debit  payment_received 100.0000
Credit order_balance    100.0000

FeeCalculated:
Debit  fees_owed         3.0000
Credit payment_received  3.0000

SettlementProcessed:
Debit  seller_payout     97.0000
Credit payment_received  97.0000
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

### Calculate Fee

```txt
POST /orders/:id/fees
```

Example body:

```json
{
  "amount": "100.0000",
  "idempotencyKey": "idem_fee_001"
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
* order creation
* idempotent order creation
* payment confirmation
* payment idempotency
* fee calculation
* ledger balance verification
* settlement idempotency
* invalid duplicate payment prevention
* concurrent order creation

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
* ledger audit trail
* running balance
* ledger balance verification

The dashboard fetches live data from the backend API.

## Concurrency and Idempotency

All financial mutation endpoints require an `idempotencyKey`.

This prevents duplicate operations when the same request is retried.

Database transactions are used so that event logs, ledger entries, and order updates are written atomically. If one write fails, the whole operation fails.

Order versioning is used to maintain event ordering and prevent invalid state transitions.

## Financial Precision

All money values are stored using Decimal precision.

The system avoids unsafe floating-point arithmetic for financial calculations.

The platform fee is calculated as:

```txt
fee = order amount × 3%
seller payout = order amount - fee
```

## Deployment

Frontend URL:

```txt
TBD
```

Backend API URL:

```txt
TBD
```

Database:

```txt
TBD
```

## Additional Documentation

More detailed explanations are available in:

* `docs/ARCHITECTURE.md`
* `docs/CONCURRENCY.md`
* `docs/FINANCIAL_RULES.md`
* `docs/CODE_REVIEW.md`
