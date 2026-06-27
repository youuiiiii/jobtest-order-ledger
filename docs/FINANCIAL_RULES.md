# Financial Rules

This document describes the accounting, precision, idempotency, and settlement
rules implemented by the system.

## Amounts

- Public API amounts are strings, not JavaScript numbers.
- Database money values use `Decimal(18,4)`.
- Fees are calculated as `amount * 0.03`.
- Stored money values are normalized to four decimal places.

`Decimal(18,4)` is used to avoid floating point drift and to keep enough
precision for high-value orders, fees, refunds, and payouts.

## Ledger Rows

Each ledger row has exactly one side:

- `debit` is non-null and `credit` is null
- `credit` is non-null and `debit` is null

The database migration adds a check constraint for this rule.

## Current Order Lifecycle

The main successful lifecycle is:

1. `CREATED` after `OrderCreated`
2. `PAID` after `PaymentConfirmed`
3. `FEE_CALCULATED` after `FeeCalculated`
4. `SHIPPED` after `OrderShipped`
5. `DELIVERED` after `OrderDelivered`
6. `SETTLED` after `SettlementProcessed`

Failure/refund branches:

- `FAILED` after `PaymentFailed`
- `REFUNDED` after `PaymentRefunded`

Invalid transitions fail before writing new events or ledger rows.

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

Refund after payment:

- debit `customer_refund`
- credit `payment_received`

Refund after fee calculation:

- debit `customer_refund`
- credit `payment_received`
- debit `payment_received`
- credit `fees_owed`

Settlement processed:

- debit `seller_payout`
- credit `payment_received`

Payment processing, payment failure, shipping, and delivery are audit/state
events. They do not create ledger rows because no money moves at those points.

## Idempotency

Mutating financial operations require an `idempotencyKey`. If the same key is
used again, the existing event or settlement is returned instead of creating a
duplicate financial record.

Settlement also enforces uniqueness by `settlementDate`, so two different
idempotency keys cannot create two settlement records for the same UTC day.

## Settlement Window

Daily settlement processes eligible orders from one UTC day:

```txt
createdAt >= settlementDate at 00:00:00.000Z
createdAt < next day at 00:00:00.000Z
```

Eligible statuses:

- `FEE_CALCULATED`
- `SHIPPED`
- `DELIVERED`

Settled orders are moved to `SETTLED`, and each settled order receives balanced
seller payout ledger entries.

## Ledger Verification

`verifyLedgerBalance(orderId)` sums all debits and subtracts all credits for one
order. A balanced order returns `0.0000`.

The test suite verifies ledger balance after order creation, payment, fee
calculation, refund, and settlement flows.

## Precision Tests

The test suite covers decimal precision edge cases including:

- `1.0000 * 3% = 0.0300`
- `10.0000 * 3% = 0.3000`
- `999999.9900 * 3% = 29999.9997`

Ledger entries are checked to stay within four decimal places.
