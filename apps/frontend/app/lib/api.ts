import type { CreateOrderDraft, LedgerEntry, Order, VerifyLedger } from "../types";

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000";

export type LoadedOrder = {
  order: Order;
  ledger: LedgerEntry[];
  verify: VerifyLedger;
};

export function nextIdempotencyKey(action: string, orderId: string) {
  return `ui_${action}_${orderId}_${Date.now()}`;
}

export async function getJson<TResponse>(url: string): Promise<TResponse> {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error("Request failed");
  }

  return response.json();
}

export async function loadOrderData(orderId: string): Promise<LoadedOrder> {
  const id = encodeURIComponent(orderId);
  const [orderResponse, ledgerResponse, verifyResponse] = await Promise.all([
    fetch(`${API_BASE_URL}/orders/${id}`),
    fetch(`${API_BASE_URL}/orders/${id}/ledger`),
    fetch(`${API_BASE_URL}/verify-ledger/${id}`)
  ]);

  if (!orderResponse.ok) {
    throw new Error(`Order ${orderId} not found`);
  }

  if (!ledgerResponse.ok) {
    throw new Error("Failed to load ledger");
  }

  if (!verifyResponse.ok) {
    throw new Error("Failed to verify ledger");
  }

  const order = (await orderResponse.json()) as Order;
  const ledgerData = (await ledgerResponse.json()) as {
    orderId: string;
    ledger: LedgerEntry[];
  };
  const verify = (await verifyResponse.json()) as VerifyLedger;

  return {
    order,
    ledger: ledgerData.ledger,
    verify
  };
}

export async function postJson<TResponse>(
  url: string,
  payload: Record<string, string>
): Promise<TResponse> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });
  const body = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      typeof body.error === "string" ? body.error : "Request failed"
    );
  }

  return body as TResponse;
}

export function createOrderPayload(draft: CreateOrderDraft) {
  const orderId = draft.orderId.trim();

  return {
    orderId,
    amount: draft.amount,
    customerId: draft.customerId,
    paymentMethod: draft.paymentMethod,
    idempotencyKey: nextIdempotencyKey("create", orderId)
  };
}
