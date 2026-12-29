# How it works

## States

```mermaid
stateDiagram-v2
    [*] --> CREATED
    CREATED --> PAID: PaymentConfirmed
    CREATED --> FAILED: PaymentFailed
    PAID --> FEE_CALCULATED: FeeCalculated
    PAID --> REFUNDED: PaymentRefunded
    FEE_CALCULATED --> REFUNDED: PaymentRefunded
    FEE_CALCULATED --> SHIPPED: OrderShipped
    SHIPPED --> DELIVERED: OrderDelivered
    FEE_CALCULATED --> SETTLED: SettlementProcessed
    SHIPPED --> SETTLED: SettlementProcessed
    DELIVERED --> SETTLED: SettlementProcessed
```

`Order` holds the current state. `EventLog` holds everything that happened, and rows are only ever added. `LedgerEntry` holds the money.

## One path for every change

Every state change goes through `applyTransition` in `order-transition.ts`. Inside one database transaction it:

1. checks that the order is in a state that allows the change,
2. updates the order only if its `version` is still the one it read,
3. adds the event,
4. adds the ledger rows.

If two requests compete, one of them finds that the version has moved and gets `409 VersionConflict`. Nothing is half saved.

## Retries

Every change needs an `idempotencyKey`, which is unique in the database.

- The same key for the same change returns the first result.
- The same key for a different order or change is refused with `409`.
- A payment passes its key on to the payment processor. If the server stops after charging the card but before saving, the retry gets the same charge back instead of making a second one.

## Money

- Amounts are strings in the API and `Decimal(18,4)` in the database. They are never JavaScript numbers.
- The fee is 3%, rounded to four decimals. The payout is the order amount minus that fee. Rounding both separately can create or lose 0.0001.

| Event | Debit | Credit | Amount |
|---|---|---|---|
| OrderCreated | order_balance | order_pending | order |
| PaymentConfirmed | payment_received | order_balance | order |
| FeeCalculated | fees_owed | payment_received | fee |
| PaymentRefunded | customer_refund | payment_received | order |
| PaymentRefunded, after the fee | payment_received | fees_owed | fee |
| SettlementProcessed | seller_payout | payment_received | order minus fee |

`order_pending` is the counterpart of the order itself. It keeps its credit after settlement and equals the fee plus the payout.

## Checking an order

`GET /verify-ledger/:id` checks two things:

- **Debits equal credits.** Rows are written in pairs, so this only fails if a row is missing or was edited.
- **No customer money is left over.** After settlement or a refund, `payment_received` must be exactly zero. This is the check that notices a wrong payout.

## Settlement

`POST /settle` pays sellers for orders created on one UTC day. An order can be paid after its day was already settled, so the same day can be settled again. New orders go into a new batch. If there is nothing new, the last batch is returned.

The pair (`settlementDate`, `batch`) is unique, so two settlement runs at the same moment cannot both pay.

## Not included

- The payment processor is a stand-in, and it forgets its charges when the server restarts.
- There are no user accounts. Anyone who can reach the API can use it.
- Refunds are for the full amount, and only before shipping.
