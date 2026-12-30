import {
  act,
  cleanup,
  fireEvent,
  render,
  screen
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import Home from "../app/page";

// The real page with a made-up server behind it.

const order = {
  id: "ord_001",
  amount: "100",
  customerId: "cust",
  paymentMethod: "card",
  status: "PAID",
  version: 3,
  stripeChargeId: "ch_1",
  events: [],
  ledgerEntries: []
};
const row = (id: string, account: string, debit: string | null, credit: string | null) => ({
  id, orderId: "ord_001", account, debit, credit, timestamp: "2026-03-10T09:00:00.000Z"
});

let answers: Record<string, { status?: number; body: unknown }>;

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const press = async (name: string) => {
  fireEvent.click(screen.getByRole("button", { name }));
  await wait(0);
};

beforeEach(() => {
  vi.useFakeTimers();
  answers = {
    "/orders/ord_001": { body: order },
    "/orders/ord_001/ledger": { body: { ledger: [] } },
    "/verify-ledger/ord_001": {
      body: { balanced: true, balance: "0.0000", heldAmount: "0.0000" }
    }
  };
  vi.stubGlobal("fetch", async (url: string) => {
    const { status = 200, body } = answers[new URL(url).pathname];
    return new Response(JSON.stringify(body), { status });
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("an error stays on the page while the order keeps refreshing", async () => {
  answers["/orders/ord_001/pay"] = { status: 402, body: { error: "CardDeclined" } };
  render(<Home />);
  await wait(0);
  await press("Pay");
  await wait(20000);

  expect(screen.getByRole("alert").textContent).toBe("CardDeclined");
});

test("a failed refresh is shown until a refresh works again", async () => {
  render(<Home />);
  await wait(0);
  answers["/orders/ord_001"].status = 500;
  await wait(5000);
  expect(screen.getByRole("alert").textContent).toContain("Could not refresh");

  answers["/orders/ord_001"].status = 200;
  await wait(5000);
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a refunded order shows no fee and no payout", async () => {
  answers["/orders/ord_001"].body = { ...order, status: "REFUNDED" };
  answers["/orders/ord_001/ledger"].body = {
    ledger: [
      row("1", "fees_owed", "3", null),
      row("2", "payment_received", null, "3"),
      row("3", "customer_refund", "100", null),
      row("4", "payment_received", null, "100"),
      row("5", "payment_received", "3", null),
      row("6", "fees_owed", null, "3")
    ]
  };
  render(<Home />);
  await wait(0);

  expect(screen.getByText("refunded to the customer")).toBeTruthy();
  expect(screen.queryByText("$97.0000")).toBeNull();
  expect(screen.getAllByText("$0.0000")).toHaveLength(3);
});

test("every field has a label", async () => {
  render(<Home />);
  await wait(0);

  for (const label of ["Amount", "Customer ID", "Payment method", /created up to/, "Auto"]) {
    expect(screen.getByLabelText(label)).toBeTruthy();
  }
  expect(screen.getAllByLabelText("Order ID")).toHaveLength(2);
});

test("settling says how many paid orders still wait for delivery", async () => {
  answers["/settle"] = { body: { waiting: { PAID: 1, SHIPPED: 2 } } };
  render(<Home />);
  await wait(0);
  await press("Settle");

  expect(
    screen.getByText("Settle day completed. Paid orders not delivered yet: 3.")
  ).toBeTruthy();
});

test("the reconciliation lists every difference", async () => {
  answers["/reconcile"] = {
    body: {
      orders: 12,
      checks: [],
      differences: [
        { check: "events and ledger", id: "ord_7", expected: "a", found: "b" }
      ]
    }
  };
  render(<Home />);
  await wait(0);
  await press("Check all orders");

  expect(screen.getByText("12 orders checked, 1 difference found.")).toBeTruthy();
  expect(screen.getByText("ord_7")).toBeTruthy();
});
