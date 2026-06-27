type StripeMockInput = {
  orderId: string;
  amount: string;
  customerId: string;
};

export class StripeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StripeError";
  }
}

export async function processPayment(input: StripeMockInput) {
  if (input.customerId.toLowerCase().includes("declined")) {
    throw new StripeError("CardDeclined");
  }

  return {
    chargeId: `ch_${input.orderId}_${input.amount.replace(".", "")}`,
    status: "succeeded" as const
  };
}
