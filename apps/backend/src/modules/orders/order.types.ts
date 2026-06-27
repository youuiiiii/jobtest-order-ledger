export type RecordOrderInput = {
  orderId: string;
  amount: string;
  customerId: string;
  paymentMethod: string;
  idempotencyKey: string;
};

export type RecordPaymentInput = {
  orderId: string;
  amount: string;
  stripeChargeId: string;
  idempotencyKey: string;
};

export type PaymentProcessingInput = {
  orderId: string;
  amount: string;
  idempotencyKey: string;
};

export type PaymentFailureInput = {
  orderId: string;
  amount: string;
  reason: string;
  idempotencyKey: string;
};

export type CalculateFeesInput = {
  orderId: string;
  idempotencyKey: string;
};

export type OrderMutationInput = {
  orderId: string;
  idempotencyKey: string;
};

export type DailySettlementInput = {
  settlementDate: string;
  idempotencyKey: string;
};
