# Order ledger

[![CI](https://github.com/youuiiiii/jobtest-order-ledger/actions/workflows/ci.yml/badge.svg)](https://github.com/youuiiiii/jobtest-order-ledger/actions/workflows/ci.yml)

A backend that follows the money of an online order from payment to seller payout. Every change is kept as an event, and every movement of money is written twice, once as a debit and once as a credit.

It started as a take-home test in June 2026. I later came back to it, found several bugs that lost or stuck money, and fixed them.

![Dashboard showing one settled order with its events and ledger, and a reconciliation that found one difference](docs/dashboard.png)

*The difference in the picture is planted: a charge that no order knows about.*

## What it handles

- **Two requests at once.** Only one can change an order. The other gets a conflict, or the first result if both used the same key.
- **Retries.** An order is charged once and refunded once, also from two devices or after a crash.
- **Rounding.** The fee and the payout always add up to the order amount, to the last 0.0001.
- **Late orders.** Settling a day also pays delivered orders from earlier days.
- **Rules in the database.** PostgreSQL itself refuses amounts of zero or less, entries that do not balance, and changes to old events or ledger rows.
- **Mistakes.** A reconciliation compares orders, events, ledger, payment processor and settlements, and lists every difference.

[How it works](docs/how-it-works.md) explains the states, the ledger and the reasons behind them.

## Bugs I found in my own versions

| Bug | What happened | Fix |
|---|---|---|
| Two devices could both charge | The second charge was not saved anywhere | The processor gets one key per order |
| Settled before delivery | The order could no longer be shipped or refunded | Only delivered orders are settled |
| Late orders were missed | A run only looked at one day | A run also takes older orders |
| One query set per order | A busy day ran out of time and nobody was paid | Rows are written in bulk. A test settles 4,000 orders |
| A reused settle key | It answered "processed" and paid nobody | Settlements no longer share keys with orders |
| The same key with another amount | The change was ignored without a word | It is refused |
| Refunds were only written down | The processor was never asked to send money | A refund has two steps and can be finished after a crash |
| A declined order stayed open | Its amount still counted as money to come | The opening entry is given back |
| Fee and payout rounded separately | Small orders ended up 0.0001 off | Only the fee is rounded, the payout is the rest |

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

Run the tests with `npm test` in `apps/backend` and in `apps/frontend`. The backend tests need the database. **They empty it first**, so they refuse to run against a database on another computer.

Compare all records with `npm run reconcile` in `apps/backend`. It ends with an error code if something disagrees.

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
| GET | `/reconcile` | |

Amounts are strings such as `"100.0000"`. A customer ID that contains `declined` makes the payment fail.

`/settle` also returns `waiting`: how many paid orders are not delivered yet, by status.

## Not included

- The payment processor is a stand-in with its own table. No real money moves, and payouts to sellers are only recorded.
- There are no webhooks, so a payment that is confirmed later is not handled.
- Refunds are for the full amount, and only before shipping. There are no partial refunds.
- There are no user accounts. Anyone who can reach the API can use it.

## Built with

Fastify, TypeScript, Prisma, PostgreSQL, Zod, Jest, Vitest and Next.js.
