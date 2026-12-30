export type EventLog = {
  id: string;
  aggregateId: string;
  eventType: string;
  payload: Record<string, unknown>;
  version: number;
  timestamp: string;
  idempotencyKey: string;
};

export type LedgerEntry = {
  id: string;
  orderId: string;
  account: string;
  debit: string | null;
  credit: string | null;
  timestamp: string;
};

export type Order = {
  id: string;
  amount: string;
  customerId: string;
  paymentMethod: string;
  status: string;
  version: number;
  stripeChargeId: string | null;
  createdAt: string;
  updatedAt: string;
  events: EventLog[];
  ledgerEntries: LedgerEntry[];
};

export type VerifyLedger = {
  orderId: string;
  balanced: boolean;
  balance: string;
  heldAmount: string;
};

export type Reconciliation = {
  orders: number;
  checks: string[];
  differences: {
    check: string;
    id: string;
    expected: string;
    found: string;
  }[];
};

export type OrderSummary = {
  amount: string;
  fee: string;
  payout: string;
  payoutDetail: string;
  paymentStatus: string;
};

export type CreateOrderDraft = {
  orderId: string;
  amount: string;
  customerId: string;
  paymentMethod: string;
};
