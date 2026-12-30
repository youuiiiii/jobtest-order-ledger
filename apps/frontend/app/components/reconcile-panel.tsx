import type { Reconciliation } from "../types";

type ReconcilePanelProps = {
  report: Reconciliation | null;
  loading: boolean;
  onCheck: () => void;
};

export function ReconcilePanel({ report, loading, onCheck }: ReconcilePanelProps) {
  return (
    <section className="border border-neutral-300 bg-white">
      <div className="flex flex-col gap-3 border-b border-neutral-300 p-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold">Reconciliation</h2>
          <p className="mt-1 text-sm text-neutral-500">
            Compares orders, events, ledger, payment processor and settlements.
          </p>
        </div>
        <button
          onClick={onCheck}
          disabled={loading}
          className="border border-neutral-950 bg-neutral-950 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {loading ? "Checking..." : "Check all orders"}
        </button>
      </div>

      <p role="status" className="p-5 text-sm text-neutral-600">
        {!report
          ? "Not checked yet."
          : `${report.orders} orders checked, ${report.differences.length || "no"} ${
              report.differences.length === 1 ? "difference" : "differences"
            } found.`}
      </p>

      {report?.differences.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-left text-sm">
            <thead className="bg-neutral-50 text-neutral-600">
              <tr>
                <th className="px-5 py-3 font-medium">Compared</th>
                <th className="px-5 py-3 font-medium">Order or settlement</th>
                <th className="px-5 py-3 font-medium">Expected</th>
                <th className="px-5 py-3 font-medium">Found</th>
              </tr>
            </thead>
            <tbody>
              {report.differences.map((difference) => (
                <tr
                  key={Object.values(difference).join()}
                  className="border-t border-neutral-200"
                >
                  <td className="px-5 py-4 font-medium">{difference.check}</td>
                  <td className="px-5 py-4 font-mono">{difference.id}</td>
                  <td className="px-5 py-4 font-mono">{difference.expected}</td>
                  <td className="px-5 py-4 font-mono">{difference.found}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
