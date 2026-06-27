import type { CreateOrderDraft } from "../types";

type CreateOrderFormProps = {
  draft: CreateOrderDraft;
  loading: boolean;
  onChange: (draft: CreateOrderDraft) => void;
  onSubmit: () => void;
};

export function CreateOrderForm({
  draft,
  loading,
  onChange,
  onSubmit
}: CreateOrderFormProps) {
  return (
    <section className="border border-neutral-300 bg-white p-5">
      <h2 className="text-base font-semibold">Create order</h2>
      <div className="mt-4 grid gap-3 text-sm">
        <input
          value={draft.orderId}
          onChange={(event) => onChange({ ...draft, orderId: event.target.value })}
          className="border border-neutral-300 px-3 py-2"
          placeholder="Order ID"
        />
        <input
          value={draft.amount}
          onChange={(event) => onChange({ ...draft, amount: event.target.value })}
          className="border border-neutral-300 px-3 py-2"
          placeholder="Amount"
        />
        <input
          value={draft.customerId}
          onChange={(event) => onChange({ ...draft, customerId: event.target.value })}
          className="border border-neutral-300 px-3 py-2"
          placeholder="Customer ID"
        />
        <input
          value={draft.paymentMethod}
          onChange={(event) =>
            onChange({ ...draft, paymentMethod: event.target.value })
          }
          className="border border-neutral-300 px-3 py-2"
          placeholder="Payment method"
        />
        <button
          onClick={onSubmit}
          disabled={loading}
          className="border border-neutral-950 bg-neutral-950 px-4 py-2 font-semibold text-white disabled:opacity-50"
        >
          {loading ? "Creating..." : "Create"}
        </button>
      </div>
    </section>
  );
}
