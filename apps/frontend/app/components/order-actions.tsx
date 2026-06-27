type OrderActionsProps = {
  disabled: boolean;
  loadingAction: string;
  onAction: (action: string) => void;
};

const actions = [
  ["pay", "Pay"],
  ["fees", "Fees"],
  ["refund", "Refund"],
  ["ship", "Ship"],
  ["deliver", "Deliver"]
] as const;

export function OrderActions({
  disabled,
  loadingAction,
  onAction
}: OrderActionsProps) {
  return (
    <section className="border border-neutral-300 bg-white p-5">
      <h2 className="text-base font-semibold">Order actions</h2>
      <div className="mt-4 grid grid-cols-2 gap-2 text-sm">
        {actions.map(([action, label]) => (
          <button
            key={action}
            onClick={() => onAction(action)}
            disabled={disabled}
            className="border border-neutral-300 bg-white px-3 py-2 font-semibold disabled:opacity-50"
          >
            {loadingAction === label ? "Working..." : label}
          </button>
        ))}
      </div>
    </section>
  );
}
