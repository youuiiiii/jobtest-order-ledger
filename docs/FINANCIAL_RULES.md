# Financial Rules

This document describes the accounting rules that are implemented now and the
rules that still need to be added before the project is submission-ready.

## Amounts

- Public API amounts are strings, not JavaScript numbers.
- Database money values use `Decimal(18,4)`.
- Fees are calculated as `amount * 0.03`.
- Stored money values are normalized to four decimal places.

`Decimal(18,4)` is used to avoid floating point drift and to keep enough
precision for high-value orders, fees, and payouts.

## Ledger Rows

Each ledger row has exactly one side:

- `debit` is non-null and `credit` is null
- `credit` is non-null and `debit` is null

The database migration adds a check constraint for this rule.

## Current Order Lifecycle

The currently implemented lifecycle is:

1. `CREATED` after `OrderCreated`
2. `PAID` after `PaymentConfirmed`
3. `FEE_CALCULATED` after `FeeCalculated`
4. `SETTLED` after `SettlementProcessed`

Invalid transitions fail before writing new events.

## Current Accounting Entries

Order created:

- debit `order_balance`
- credit `order_pending`

Payment confirmed:

- debit `payment_received`
- credit `order_balance`

Fee calculated:

- debit `fees_owed`
- credit `payment_received`

Settlement processed:

- debit `seller_payout`
- credit `payment_received`

## Idempotency

Mutating financial operations require an `idempotencyKey`. If the same key is
used again, the existing event or settlement is returned instead of creating a
duplicate financial record.

## Ledger Verification

`verifyLedgerBalance(orderId)` sums all debits and subtracts all credits for one
order. A balanced order returns `0.0000`.

## Remaining Rules

- Refund accounting is not implemented yet.
- `PaymentProcessing` and `PaymentFailed` events are defined but not fully used.
- Shipping and delivery transitions are not implemented yet.
- Settlement currently uses all `FEE_CALCULATED` orders instead of a strict
  per-day settlement window.
- Integration tests still need to prove precision, idempotency, and concurrency
  behavior against a real Postgres database.
