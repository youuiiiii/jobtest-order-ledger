import { formatDecimal, formatUnits, toUnits } from "../lib/money";
import type { LedgerEntry, VerifyLedger } from "../types";

type LedgerTableProps = {
  ledger: LedgerEntry[];
  verify: VerifyLedger | null;
};

export function LedgerTable({ ledger, verify }: LedgerTableProps) {
  const rows = ledger.reduce<{ entry: LedgerEntry; runningBalance: number }[]>(
    (all, entry) => {
      const before = all.at(-1)?.runningBalance ?? 0;
      const change = toUnits(entry.debit) - toUnits(entry.credit);

      return [...all, { entry, runningBalance: before + change }];
    },
    []
  );

  return (
    <section className="border border-neutral-300 bg-white">
      <div className="flex flex-col gap-1 border-b border-neutral-300 p-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold">Ledger audit trail</h2>
          <p className="mt-1 text-sm text-neutral-500">
            Every mutation creates balanced debit and credit entries.
          </p>
        </div>
        <p className="font-mono text-sm text-emerald-700">
          balance: {verify?.balance ?? "0.0000"}
        </p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-left text-sm">
          <thead className="bg-neutral-50 text-neutral-500">
            <tr>
              <th className="px-5 py-3 font-medium">Account</th>
              <th className="px-5 py-3 text-right font-medium">Debit</th>
              <th className="px-5 py-3 text-right font-medium">Credit</th>
              <th className="px-5 py-3 text-right font-medium">
                Running balance
              </th>
            </tr>
          </thead>

          <tbody>
            {rows.map(({ entry, runningBalance }) => {
              return (
                <tr key={entry.id} className="border-t border-neutral-200">
                  <td className="px-5 py-4 font-medium">{entry.account}</td>
                  <td className="px-5 py-4 text-right font-mono">
                    {entry.debit ? formatDecimal(entry.debit) : "-"}
                  </td>
                  <td className="px-5 py-4 text-right font-mono">
                    {entry.credit ? formatDecimal(entry.credit) : "-"}
                  </td>
                  <td className="px-5 py-4 text-right font-mono">
                    {formatUnits(runningBalance)}
                  </td>
                </tr>
              );
            })}

            {ledger.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-5 py-8 text-center text-neutral-500">
                  No ledger entries loaded.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}
