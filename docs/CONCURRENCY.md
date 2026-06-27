# Concurrency

The backend currently uses optimistic concurrency on `Order.version` for payment
and fee flows.

For these mutations, the service reads the current order, calculates the next
event version, then updates the order with a guarded `updateMany`:

- expected `id`
- expected `version`
- expected `status`

If another request already changed the order, the guarded update affects zero
rows and the service returns `VersionConflict`. This prevents two concurrent
payment calls from both appending `PaymentConfirmed`.

Every mutation also checks `EventLog.idempotencyKey` first. A repeated request
with the same key returns the existing event. A different key racing against the
same order still needs to pass the version and state checks, so only one valid
transition should win.

## Implemented

- Payment transition requires the order to still be `CREATED`.
- Fee transition requires the order to still be `PAID`.
- Duplicate idempotency keys return the existing event instead of creating a new
  event.
- Stale competing mutations return `VersionConflict`.

## Remaining Work

- Add database-backed tests for concurrent `recordPayment` calls.
- Add a 100-order concurrent insert test.
- Add a 1,000-order load scenario.
- Review transaction isolation after load testing against Postgres.
- Make settlement concurrency stricter so two settlement requests for the same
  date cannot race into partial work.
