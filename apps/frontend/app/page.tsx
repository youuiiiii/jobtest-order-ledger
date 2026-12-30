"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CreateOrderForm } from "./components/create-order-form";
import { EventTimeline } from "./components/event-timeline";
import { LedgerTable } from "./components/ledger-table";
import { OrderActions } from "./components/order-actions";
import { OrderSummaryCard } from "./components/order-summary-card";
import { PaymentProcessorCard } from "./components/payment-processor-card";
import { ReconcilePanel } from "./components/reconcile-panel";
import { SettlementPanel } from "./components/settlement-panel";
import { StatusMetrics } from "./components/status-metrics";
import {
  API_BASE_URL,
  createOrderPayload,
  getJson,
  loadOrderData,
  nextIdempotencyKey,
  postJson
} from "./lib/api";
import { today } from "./lib/date";
import { summarize } from "./lib/summary";
import type {
  CreateOrderDraft,
  LedgerEntry,
  Order,
  Reconciliation,
  VerifyLedger
} from "./types";

export default function Home() {
  const [orderId, setOrderId] = useState("ord_001");
  const [order, setOrder] = useState<Order | null>(null);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [verify, setVerify] = useState<VerifyLedger | null>(null);
  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [refreshError, setRefreshError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [settlementDate, setSettlementDate] = useState(today);
  const [report, setReport] = useState<Reconciliation | null>(null);
  const [draft, setDraft] = useState<CreateOrderDraft>({
    orderId: "ord_001",
    amount: "100.0000",
    customerId: "cust_001",
    paymentMethod: "card"
  });

  // A quiet refresh runs in the background. It must not wipe the message of the
  // last action, so it has its own error.
  const loadOrder = useCallback(async (targetOrderId: string, quiet = false) => {
    if (!targetOrderId.trim()) return;

    if (!quiet) {
      setLoading(true);
      setSuccessMessage("");
      setErrorMessage("");
    }

    try {
      const data = await loadOrderData(targetOrderId);

      setOrder(data.order);
      setLedger(data.ledger);
      setVerify(data.verify);
      setRefreshError("");
    } catch (error) {
      if (quiet) {
        setRefreshError("Could not refresh. The order below may be out of date.");
        return;
      }

      setOrder(null);
      setLedger([]);
      setVerify(null);
      setErrorMessage(error instanceof Error ? error.message : "Unknown error");
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  async function sendMutation(
    label: string,
    url: string,
    payload: Record<string, string>,
    nextOrderId = orderId,
    describe: (body: Record<string, unknown>) => string = () => ""
  ) {
    setActionLoading(label);
    setErrorMessage("");
    setSuccessMessage("");

    try {
      const body = await postJson<Record<string, unknown>>(url, payload);
      setSuccessMessage(`${label} completed. ${describe(body)}`.trim());
      setOrderId(nextOrderId);
      await loadOrder(nextOrderId, true);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Unknown error");
    } finally {
      setActionLoading("");
    }
  }

  async function createOrder() {
    const payload = createOrderPayload(draft);
    await sendMutation("Create order", `${API_BASE_URL}/orders`, payload, payload.orderId);
  }

  async function runOrderAction(action: string) {
    if (!order) return;

    const idempotencyKey = nextIdempotencyKey(action, order.id);
    const base = `${API_BASE_URL}/orders/${encodeURIComponent(order.id)}`;
    const actions: Record<string, { label: string; url: string; payload: Record<string, string> }> = {
      pay: {
        label: "Pay",
        url: `${base}/pay`,
        payload: { amount: order.amount, idempotencyKey }
      },
      fees: {
        label: "Fees",
        url: `${base}/fees`,
        payload: { idempotencyKey }
      },
      refund: {
        label: "Refund",
        url: `${base}/refund`,
        payload: { idempotencyKey }
      },
      ship: {
        label: "Ship",
        url: `${base}/ship`,
        payload: { idempotencyKey }
      },
      deliver: {
        label: "Deliver",
        url: `${base}/deliver`,
        payload: { idempotencyKey }
      }
    };

    const selected = actions[action];
    await sendMutation(selected.label, selected.url, selected.payload, order.id);
  }

  async function settleOrders() {
    await sendMutation(
      "Settle day",
      `${API_BASE_URL}/settle`,
      {
        settlementDate,
        idempotencyKey: nextIdempotencyKey("settle", settlementDate)
      },
      orderId,
      ({ waiting }) => {
        const count = Object.values(waiting as Record<string, number>).reduce(
          (sum, value) => sum + value,
          0
        );

        return count ? `Paid orders not delivered yet: ${count}.` : "";
      }
    );
  }

  async function checkAllOrders() {
    setActionLoading("Reconcile");
    setErrorMessage("");
    setSuccessMessage("");

    try {
      setReport(await getJson<Reconciliation>(`${API_BASE_URL}/reconcile`));
    } catch {
      setReport(null);
      setErrorMessage("The orders could not be checked. Try again.");
    } finally {
      setActionLoading("");
    }
  }

  // Show the example order if it exists. On an empty database there is none yet.
  useEffect(() => {
    loadOrderData("ord_001").then(
      (data) => {
        setOrder(data.order);
        setLedger(data.ledger);
        setVerify(data.verify);
      },
      () => undefined
    );
  }, []);

  // Refresh the order on screen, not the ID that is still being typed.
  const loadedOrderId = order?.id;

  useEffect(() => {
    if (!autoRefresh || !loadedOrderId) return;

    const timer = window.setInterval(() => {
      loadOrder(loadedOrderId, true);
    }, 5000);

    return () => window.clearInterval(timer);
  }, [autoRefresh, loadedOrderId, loadOrder]);

  const summary = useMemo(() => summarize(order, ledger), [order, ledger]);

  const metrics = [
    {
      label: "Order status",
      value: order?.status ?? "-",
      detail: `version ${order?.version ?? "-"}`
    },
    {
      label: "Ledger balance",
      value: verify?.balance ?? "0.0000",
      detail: !verify
        ? "no order loaded"
        : verify.balanced
          ? `holding $${verify.heldAmount}`
          : "does not add up"
    },
    {
      label: "Events",
      value: String(order?.events.length ?? 0),
      detail: autoRefresh ? "auto refresh on" : "manual refresh"
    },
    {
      label: "Seller payout",
      value: `$${summary.payout}`,
      detail: summary.payoutDetail
    }
  ];

  const actionDisabled = !order || Boolean(actionLoading);

  return (
    <main className="min-h-screen bg-neutral-100 text-neutral-950">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 px-4 py-5 sm:px-6 lg:px-8">
        <header className="flex flex-col gap-4 border-b border-neutral-300 pb-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 className="text-3xl font-semibold text-neutral-950">
              Seller order ledger
            </h1>
            <p className="mt-2 text-sm text-neutral-600">
              Create an order, take it through payment, fees, shipping and
              settlement, and see every event and ledger row it leaves behind.
            </p>
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-2 sm:flex-row">
              <label className="flex items-center gap-2 text-sm">
                Order ID
                <input
                  value={orderId}
                  onChange={(event) => setOrderId(event.target.value)}
                  className="min-w-0 flex-1 border border-neutral-300 bg-white px-3 py-2"
                />
              </label>
              <button
                onClick={() => loadOrder(orderId)}
                className="border border-neutral-950 bg-neutral-950 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                disabled={loading}
              >
                {loading ? "Loading..." : "Load"}
              </button>
              <label className="flex items-center gap-2 border border-neutral-300 bg-white px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  checked={autoRefresh}
                  onChange={(event) => setAutoRefresh(event.target.checked)}
                />
                Auto
              </label>
            </div>

            <StatusMetrics metrics={metrics} />
          </div>
        </header>

        {[errorMessage, refreshError].filter(Boolean).map((message) => (
          <p
            key={message}
            role="alert"
            className="border border-red-300 bg-red-50 p-4 text-sm text-red-700"
          >
            {message}
          </p>
        ))}

        {successMessage ? (
          <p
            role="status"
            className="border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-800"
          >
            {successMessage}
          </p>
        ) : null}

        <section className="grid gap-5 xl:grid-cols-[380px_1fr]">
          <aside className="flex min-w-0 flex-col gap-5">
            <CreateOrderForm
              draft={draft}
              loading={actionLoading === "Create order"}
              onChange={setDraft}
              onSubmit={createOrder}
            />
            <OrderSummaryCard order={order} summary={summary} />
            <OrderActions
              disabled={actionDisabled}
              loadingAction={actionLoading}
              onAction={runOrderAction}
            />
            <SettlementPanel
              date={settlementDate}
              loading={actionLoading === "Settle day"}
              onDateChange={setSettlementDate}
              onSettle={settleOrders}
            />
            <PaymentProcessorCard order={order} />
          </aside>

          <div className="flex min-w-0 flex-col gap-5">
            <EventTimeline order={order} />
            <LedgerTable ledger={ledger} verify={verify} />
            <ReconcilePanel
              report={report}
              loading={actionLoading === "Reconcile"}
              onCheck={checkAllOrders}
            />
          </div>
        </section>
      </div>
    </main>
  );
}
