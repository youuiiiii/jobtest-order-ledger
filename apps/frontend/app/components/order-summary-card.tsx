import type { Order, OrderSummary } from "../types";

type OrderSummaryCardProps = {
  order: Order | null;
  summary: OrderSummary;
};

export function OrderSummaryCard({ order, summary }: OrderSummaryCardProps) {
  return (
    <section className="border border-neutral-300 bg-white p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm text-neutral-500">Order</p>
          <h2 className="mt-1 break-all text-xl font-semibold">
            {order?.id ?? "No order loaded"}
          </h2>
        </div>
        <span className="border border-emerald-300 bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-800">
          {order?.status ?? "-"}
        </span>
      </div>

      <dl className="mt-6 grid grid-cols-2 gap-4 text-sm">
        <div>
          <dt className="text-neutral-500">Amount</dt>
          <dd className="mt-1 font-mono text-lg">${summary.amount}</dd>
        </div>
        <div>
          <dt className="text-neutral-500">Fee</dt>
          <dd className="mt-1 font-mono text-lg">${summary.fee}</dd>
        </div>
        <div>
          <dt className="text-neutral-500">Payout</dt>
          <dd className="mt-1 font-mono text-lg">${summary.payout}</dd>
        </div>
        <div>
          <dt className="text-neutral-500">Payment</dt>
          <dd className="mt-1 text-lg font-medium">{summary.paymentStatus}</dd>
        </div>
      </dl>
    </section>
  );
}
