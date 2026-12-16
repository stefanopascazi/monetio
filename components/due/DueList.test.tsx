import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { type DueView, DueList } from "./DueList";

vi.mock("@/app/actions/rules", () => ({ markEntryPaid: vi.fn() }));
vi.mock("@/app/actions/overrides", () => ({ clearOccurrenceAmount: vi.fn(), setOccurrenceAmount: vi.fn() }));

const due = (key: string, accountId: string, description: string): DueView => ({
  key,
  accountId,
  date: "2026-12-20",
  description,
  amountCents: -5000,
  accountName: accountId,
  frequency: "monthly",
  estimated: false,
  confirmed: false,
  note: null,
  canConfirm: false,
  payable: true,
  kind: "expense",
  paymentMethod: null,
  feeCents: 0,
});

const accounts = [
  { id: "a", name: "Conto A" },
  { id: "b", name: "Conto B" },
  { id: "c", name: "Conto C" },
];
const items = [due("1", "a", "Luce"), due("2", "b", "Gas"), due("3", "c", "Internet")];

describe("DueList", () => {
  it("filters deadlines by several accounts", async () => {
    render(<DueList items={items} today="2026-12-16" accounts={accounts} />);
    expect(screen.getByText("Internet")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Conto A" }));
    await userEvent.click(screen.getByRole("button", { name: "Conto B" }));
    expect(screen.getByText("Luce")).toBeInTheDocument();
    expect(screen.getByText("Gas")).toBeInTheDocument();
    expect(screen.queryByText("Internet")).not.toBeInTheDocument();
  });
});
