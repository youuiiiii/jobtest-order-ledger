type SettlementPanelProps = {
  date: string;
  loading: boolean;
  onDateChange: (date: string) => void;
  onSettle: () => void;
};

export function SettlementPanel({
  date,
  loading,
  onDateChange,
  onSettle
}: SettlementPanelProps) {
  return (
    <section className="border border-neutral-300 bg-white p-5">
      <h2 className="text-base font-semibold">Daily settlement</h2>
      <div className="mt-4 flex items-end gap-2 text-sm">
        <label className="grid min-w-0 flex-1 gap-1">
          Delivered orders created up to
          <input
            type="date"
            value={date}
            onChange={(event) => onDateChange(event.target.value)}
            className="min-w-0 border border-neutral-300 px-3 py-2"
          />
        </label>
        <button
          onClick={onSettle}
          disabled={loading}
          className="border border-neutral-950 bg-neutral-950 px-4 py-2 font-semibold text-white disabled:opacity-50"
        >
          {loading ? "Settling..." : "Settle"}
        </button>
      </div>
    </section>
  );
}
