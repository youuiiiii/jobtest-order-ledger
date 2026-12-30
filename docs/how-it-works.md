# How it works

## States

```mermaid
stateDiagram-v2
    [*] --> CREATED
    CREATED --> PAID: PaymentConfirmed
    CREATED --> FAILED: PaymentFailed
    PAID --> FEE_CALCULATED: FeeCalculated
    PAID --> REFUNDING: RefundRequested
    FEE_CALCULATED --> REFUNDING: RefundRequested
    REFUNDING --> REFUNDED: PaymentRefunded
    FEE_CALCULATED --> SHIPPED: OrderShipped
    SHIPPED --> DELIVERED: OrderDelivered
    DELIVERED --> SETTLED: SettlementProcessed
```

`Order` holds the current state. `EventLog` holds everything that happened, and `LedgerEntry` holds the money. Rows in those two tables can only be added.

## One path for every change

Every change to one order goes through `applyTransition` in `order-transition.ts`. Inside one database transaction it:

1. checks that the order is in a state that allows the change,
2. updates the order only if its `version` is still the one it read,
3. adds the event,
4. adds the ledger rows.

Settlement changes many orders at once, so it does the same four steps in bulk.

If two requests compete, one of them finds that the version has moved and gets `409 VersionConflict`. Nothing is half saved.

## Retries

Every change needs an `idempotencyKey`, which is unique in the database.

- The same key for the same change returns the first result.
- The same key for a different order, change or amount is refused with `409`.
- The payment processor gets a key made from the order: `pay:<order>` or `refund:<order>`. Two devices, or a new click after a crash, get the first charge back instead of making a second one.
- A declined payment ends the order. The customer places a new one.

## Money

- Amounts are strings in the API and `Decimal(18,4)` in the database. They are never JavaScript numbers.
- The fee is 3%, rounded to four decimals. The payout is the order amount minus that fee. Rounding both separately can create or lose 0.0001.

| Event | Debit | Credit | Amount |
|---|---|---|---|
| OrderCreated | order_balance | order_pending | order |
| PaymentConfirmed | payment_received | order_balance | order |
| PaymentFailed | order_pending | order_balance | order |
| FeeCalculated | fees_owed | payment_received | fee |
| PaymentRefunded | customer_refund | payment_received | order |
| PaymentRefunded, after the fee | payment_received | fees_owed | fee |
| SettlementProcessed | seller_payout | payment_received | order minus fee |

`order_pending` is the counterpart of the order itself. It keeps its credit after settlement and equals the fee plus the payout. A declined payment gives the opening entry back, so both accounts end at zero.

## Refunds

A refund takes two steps, because the processor is another system.

1. The order becomes `REFUNDING`. It can no longer be shipped.
2. The processor sends the money. Then the order becomes `REFUNDED` and the ledger rows are added.

If the server stops in between, the order stays `REFUNDING`. The next refund request finishes the job.

## What the database refuses

These rules hold even for someone who goes around the application:

- an order, ledger or processor amount of zero or less,
- a transaction that leaves the ledger of an order out of balance,
- changing or deleting an event or a ledger row.

Rows from before these rules are not checked. The owner of the database can still switch the rules off, which is why the reconciliation exists.

## Checking an order

`GET /verify-ledger/:id` checks two things:

- **Debits equal credits.** Rows are written in pairs, so this only fails if a row is missing or was edited.
- **No customer money is left over.** After settlement or a refund, `payment_received` must be exactly zero. This is the check that notices a wrong payout.

## Checking everything

`npm run reconcile`, `GET /reconcile` and the button on the page all make the same five comparisons over the whole database:

| Compared | Finds, for example |
|---|---|
| Order and its events | A status or amount that was changed by hand |
| Events and ledger | A missing ledger row, or a pair that follows from no event |
| Fee, payout and order amount | A payout that is 0.0001 too high everywhere |
| Events and payment processor | A double charge, or a refund that was never sent |
| Settlement and its payouts | A settlement with the wrong total |

A payment that is being made at that moment can show up as a charge without an event. It is gone in the next report. Two kinds of older orders also show up, because their old rows are not rewritten:

- refunds from before the processor had its own table, which were never sent,
- declined orders from before their opening entry was given back.

## Settlement

`POST /settle` pays sellers for delivered orders created up to the end of one UTC day. Orders from earlier days are included, so a late order goes along with the next run. The same day can be settled again in a new batch. If there is nothing new, the last batch is returned.

The first step marks the orders as settled and locks them. A second run at the same moment waits, and then finds nothing left to pay.
