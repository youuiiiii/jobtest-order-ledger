"use client";

import { useEffect, useMemo, useState } from "react";

type EventLog = {
  id: string;
  aggregateId: string;
  eventType: string;
  payload: Record<string, unknown>;
  version: number;
  timestamp: string;
  idempotencyKey: string;
};

type LedgerEntry = {
  id: string;
  orderId: string;
  account: string;
  debit: string | null;
  credit: string | null;
  timestamp: string;
};

type Order = {
  id: string;
  amount: string;
  customerId: string;
  paymentMethod: string;
  status: string;
  version: number;
  stripeChargeId: string | null;
  createdAt: string;
  updatedAt: string;
  events: EventLog[];
  ledgerEntries: LedgerEntry[];
};

type VerifyLedger = {
  orderId: string;
  balanced: boolean;
  balance: string;
};

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000";

function toUnits(value: string | null | undefined): number {
  if (!value) return 0;

  const [wholePart, decimalPart = ""] = value.split(".");
  const normalizedDecimal = decimalPart.padEnd(4, "0").slice(0, 4);

  return Number(wholePart) * 10000 + Number(normalizedDecimal);
}

function formatUnits(units: number): string {
  const sign = units < 0 ? "-" : "";
  const abs = Math.abs(units);
  const whole = Math.floor(abs / 10000);
  const decimal = String(abs % 10000).padStart(4, "0");

  return `${sign}${whole}.${decimal}`;
}

function formatDecimal(value: string | null | undefined): string {
  return formatUnits(toUnits(value));
}

function findEvent(order: Order | null, eventType: string) {
  return order?.events.find((event) => event.eventType === eventType);
}

export default function Home() {
  const [orderId, setOrderId] = useState("ord_001");
  const [order, setOrder] = useState<Order | null>(null);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [verify, setVerify] = useState<VerifyLedger | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function loadOrder(targetOrderId = orderId) {
    setLoading(true);
    setErrorMessage("");

    try {
      const [orderResponse, ledgerResponse, verifyResponse] =
        await Promise.all([
          fetch(`${API_BASE_URL}/orders/${targetOrderId}`),
          fetch(`${API_BASE_URL}/orders/${targetOrderId}/ledger`),
          fetch(`${API_BASE_URL}/verify-ledger/${targetOrderId}`)
        ]);

      if (!orderResponse.ok) {
        throw new Error(`Order ${targetOrderId} not found`);
      }

      if (!ledgerResponse.ok) {
        throw new Error("Failed to load ledger");
      }

      if (!verifyResponse.ok) {
        throw new Error("Failed to verify ledger");
      }

      const orderData = (await orderResponse.json()) as Order;
      const ledgerData = (await ledgerResponse.json()) as {
        orderId: string;
        ledger: LedgerEntry[];
      };
      const verifyData = (await verifyResponse.json()) as VerifyLedger;

      setOrder(orderData);
      setLedger(ledgerData.ledger);
      setVerify(verifyData);
    } catch (error) {
      setOrder(null);
      setLedger([]);
      setVerify(null);
      setErrorMessage(error instanceof Error ? error.message : "Unknown error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadOrder("ord_001");
  }, []);

  const summary = useMemo(() => {
    const amount = order?.amount ?? "0.0000";

    const feeEntry = ledger.find(
      (entry) => entry.account === "fees_owed" && entry.debit
    );

    const payoutEntry = ledger.find(
      (entry) => entry.account === "seller_payout" && entry.debit
    );

    const fee = feeEntry?.debit ?? "0.0000";

    const payout =
      payoutEntry?.debit ??
      formatUnits(toUnits(amount) - toUnits(fee));

    const paymentConfirmed = Boolean(findEvent(order, "PaymentConfirmed"));

    return {
      amount: formatDecimal(amount),
      fee: formatDecimal(fee),
      payout: formatDecimal(payout),
      paymentStatus: paymentConfirmed ? "Confirmed" : "Pending"
    };
  }, [order, ledger]);

  const metrics = [
    {
      label: "Order status",
      value: order?.status ?? "-",
      detail: `version ${order?.version ?? "-"}`
    },
    {
      label: "Ledger balance",
      value: verify?.balance ?? "0.0000",
      detail: verify?.balanced ? "debits = credits" : "not balanced"
    },
    {
      label: "Fee rate",
      value: "3%",
      detail: "Decimal(18,4)"
    },
    {
      label: "Settlement",
      value: `$${summary.payout}`,
      detail: "ready payout"
    }
  ];

  let runningBalance = 0;

  return (
    <main className="min-h-screen bg-neutral-100 text-neutral-950">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-5 sm:px-6 lg:px-8">
        <header className="flex flex-col gap-4 border-b border-neutral-300 pb-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">
              Entropi Financial Operations
            </p>
            <h1 className="mt-2 text-3xl font-semibold text-neutral-950">
              Seller order ledger
            </h1>
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex gap-2">
              <input
                value={orderId}
                onChange={(event) => setOrderId(event.target.value)}
                className="border border-neutral-300 bg-white px-3 py-2 text-sm"
                placeholder="Order ID"
              />
              <button
                onClick={() => loadOrder(orderId)}
                className="border border-neutral-950 bg-neutral-950 px-4 py-2 text-sm font-semibold text-white"
              >
                {loading ? "Loading..." : "Load"}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              {metrics.map((metric) => (
                <section
                  key={metric.label}
                  className="border border-neutral-300 bg-white p-3"
                >
                  <p className="text-neutral-500">{metric.label}</p>
                  <p className="mt-1 text-xl font-semibold">{metric.value}</p>
                  <p className="mt-1 text-xs text-neutral-500">
                    {metric.detail}
                  </p>
                </section>
              ))}
            </div>
          </div>
        </header>

        {errorMessage ? (
          <section className="border border-red-300 bg-red-50 p-4 text-sm text-red-700">
            {errorMessage}
          </section>
        ) : null}

        <section className="grid gap-5 lg:grid-cols-[360px_1fr]">
          <aside className="flex flex-col gap-5">
            <section className="border border-neutral-300 bg-white p-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm text-neutral-500">Order</p>
                  <h2 className="mt-1 text-xl font-semibold">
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
                  <dd className="mt-1 text-lg font-medium">
                    {summary.paymentStatus}
                  </dd>
                </div>
              </dl>
            </section>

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
          </aside>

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
                  {ledger.map((entry) => {
                    runningBalance +=
                      toUnits(entry.debit) - toUnits(entry.credit);

                    return (
                      <tr
                        key={entry.id}
                        className="border-t border-neutral-200"
                      >
                        <td className="px-5 py-4 font-medium">
                          {entry.account}
                        </td>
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
                      <td
                        colSpan={4}
                        className="px-5 py-8 text-center text-neutral-500"
                      >
                        No ledger entries loaded.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>
        </section>
      </div>
    </main>
  );
}