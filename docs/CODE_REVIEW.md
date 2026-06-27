
## `docs/CODE_REVIEW.md`

```md
# Code Review Findings

The provided recordPayment example contains several financial and concurrency risks.

## 1. Race Condition

The code checks whether payment_received > 0 before writing the payment. Two concurrent requests can pass the check at the same time and both create payment records.

## 2. Missing Database Transaction

The code creates the event and updates the order separately. If one operation succeeds and the other fails, the system can enter an inconsistent state.

## 3. Stripe Charge Before Safe State Lock

The payment provider is called before the database state is safely locked. A charge can succeed externally while the internal database write fails.

## 4. Missing Double-Entry Ledger

The code records a payment event but does not create balanced debit and credit ledger entries. This violates the financial ledger requirement.

## 5. Unsafe Version Increment

The code uses order.version + 1 without optimistic concurrency control. Concurrent requests can calculate the same next version.

## 6. Weak Idempotency Protection

The idempotency check is not enough under concurrency. Two requests can both pass the existing-event check before either inserts the event.

## 7. No Strict State Machine

The code only checks payment_received > 0. It does not validate allowed order state transitions such as CREATED → PAID → FEE_CALCULATED → SETTLED.

## 8. Precision Risk

The code does not clearly enforce Decimal(18,4) handling. Financial amounts should not rely on unsafe floating-point arithmetic.

## 9. Partial Failure Risk

If Stripe succeeds but the event creation or order update fails, the system cannot reliably know whether the payment should be retried, reversed, or reconciled.

## 10. No Ledger Balance Verification

The code does not verify that debits equal credits after the mutation.