# Order ledger

[![CI](https://github.com/youuiiiii/jobtest-order-ledger/actions/workflows/ci.yml/badge.svg)](https://github.com/youuiiiii/jobtest-order-ledger/actions/workflows/ci.yml)

A backend that follows the money of an online order from payment to seller payout. Every change is kept as an event, and every movement of money is written twice, once as a debit and once as a credit.

It started as a take-home test in June 2026. I later came back to it, found several bugs that lost or stuck money, and fixed them.

![Dashboard showing one settled order with its events and ledger](docs/dashboard.png)

## What it handles

- **Two requests at once.** Only one can change an order. The other gets a conflict.
- **Retries.** Sending the same request again never charges, refunds or pays out twice.
- **Rounding.** The fee and the payout always add up to the order amount, to the last 0.0001.
- **Late payments.** An order paid after its day was settled is picked up by the next run.
- **Mistakes.** Each order can be checked for customer money that is still sitting where it should not be.

[How it works](docs/how-it-works.md) explains the states, the ledger and the reasons behind them.

## Bugs I found in my first version

| Bug | What happened | Fix |
|---|---|---|
| One settlement per day | Orders paid later that day were never paid out | A day can be settled again in batches |
| Fee and payout rounded separately | Small orders ended up 0.0001 off | Only the fee is rounded, the payout is the rest |
| The ledger check compared pairs | It said "balanced" for those same orders | It also checks that no customer money is left |
| The charge came before the retry check | A retry called the payment processor again | Finished payments return first, and the key goes to the processor |

Each one has a test in [`money-bugs.test.ts`](apps/backend/tests/money-bugs.test.ts).

## Run it

You need Node 22 and Docker.

```bash
docker compose up -d

cd apps/backend
cp .env.example .env
npm install
npx prisma generate
npm run migrate:deploy
npm run dev            # http://localhost:4000

cd ../frontend         # in a second terminal
npm install
npm run dev            # http://localhost:3000
```

Run the tests with `npm test` in `apps/backend`. They need the database.

## API

| Method | Path | Body |
|---|---|---|
| POST | `/orders` | `orderId`, `amount`, `customerId`, `paymentMethod`, `idempotencyKey` |
| POST | `/orders/:id/pay` | `amount`, `idempotencyKey` |
| POST | `/orders/:id/fees`, `/refund`, `/ship`, `/deliver` | `idempotencyKey` |
| POST | `/settle` | `settlementDate` (YYYY-MM-DD), `idempotencyKey` |
| GET | `/orders/:id` | |
| GET | `/orders/:id/ledger` | |
| GET | `/verify-ledger/:id` | |

Amounts are strings such as `"100.0000"`. A customer ID that contains `declined` makes the payment fail.

## Built with

Fastify, TypeScript, Prisma, PostgreSQL, Zod, Jest and Next.js.
