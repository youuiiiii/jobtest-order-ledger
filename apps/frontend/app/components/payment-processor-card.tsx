import type { Order } from "../types";

type PaymentProcessorCardProps = {
  order: Order | null;
};

export function PaymentProcessorCard({ order }: PaymentProcessorCardProps) {
  return (
    <section className="border border-neutral-300 bg-white p-5">
      <h2 className="text-base font-semibold">Payment processor</h2>
      <dl className="mt-4 space-y-3 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-neutral-500">Customer</dt>
          <dd className="font-mono">{order?.customerId ?? "-"}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-neutral-500">Charge</dt>
          <dd className="max-w-44 truncate font-mono">
            {order?.stripeChargeId ?? "-"}
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-neutral-500">Idempotency</dt>
          <dd className="font-medium text-emerald-700">enforced</dd>
        </div>
      </dl>
    </section>
  );
}
