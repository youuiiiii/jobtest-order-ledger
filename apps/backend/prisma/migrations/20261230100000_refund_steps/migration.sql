-- A refund now has two steps: ask the payment processor, then record it.
-- New enum values can only be used after this migration is finished.
ALTER TYPE "OrderStatus" ADD VALUE 'REFUNDING';
ALTER TYPE "EventType" ADD VALUE 'RefundRequested';
