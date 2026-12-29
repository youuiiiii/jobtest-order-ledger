type ChargeInput = {
  orderId: string;
  amount: string;
  customerId: string;
  idempotencyKey: string;
};

type Charge = { chargeId: string; status: "succeeded" };

export class StripeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StripeError";
  }
}

/** Charges made so far, by idempotency key. Real Stripe keeps these 24 hours. */
const charges = new Map<string, Charge>();

export function countCharges(orderId: string) {
  return [...charges.values()].filter(({ chargeId }) =>
    chargeId.startsWith(`ch_${orderId}_`)
  ).length;
}

/** Stands in for Stripe. Customers with "declined" in their ID are refused. */
export async function processPayment(input: ChargeInput): Promise<Charge> {
  if (input.customerId.toLowerCase().includes("declined")) {
    throw new StripeError("CardDeclined");
  }

  const earlier = charges.get(input.idempotencyKey);

  if (earlier) {
    return earlier;
  }

  const charge: Charge = {
    chargeId: `ch_${input.orderId}_${charges.size + 1}`,
    status: "succeeded"
  };
  charges.set(input.idempotencyKey, charge);

  return charge;
}
