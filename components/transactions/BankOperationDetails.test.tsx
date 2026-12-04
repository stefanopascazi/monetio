import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@monetio/ui";
import { txn } from "../../lib/domain/fixtures";
import { groupBankOperations } from "../../lib/domain/bank-operations";
import { toTxnView } from "../../lib/data/views";
import { TransactionList } from "./TransactionList";

vi.mock("@/app/actions/transactions", () => ({ updateTransaction: vi.fn(), deleteTransaction: vi.fn() }));

const accounts = [{ id: "a1", name: "Conto" }, { id: "joint", name: "Cointestato" }];
const rows = groupBankOperations([
  txn({ id: "f", accountId: "a1", kind: "transfer", counterpartAccountId: "joint", amountCents: -80000, bookedOn: "2026-12-03", description: "Quota fissa", recurringRuleId: "r1", bankBatchRef: "B", bankDescription: "Bonifico BEN cointestato" }),
  txn({ id: "s", accountId: "a1", kind: "transfer", counterpartAccountId: "joint", amountCents: -23300, bookedOn: "2026-12-03", description: "Quota spesa", contributionRuleId: "c1", bankBatchRef: "B", bankDescription: "Bonifico BEN cointestato" }),
]);
const items = rows.map((r) => toTxnView(r, accounts, []));

describe("bank operation in the movement list (#144)", () => {
  it("shows the bank movement with its total and what it paid", async () => {
    render(<ToastProvider><TransactionList items={items} accounts={accounts} categories={[]} /></ToastProvider>);
    expect(screen.getByText("Bonifico BEN cointestato")).toBeInTheDocument();
    expect(screen.getByText(/Abbinato a Quota fissa, Quota spesa/)).toBeInTheDocument();
    await userEvent.click(screen.getByText("Bonifico BEN cointestato"));
    expect(await screen.findByText(/Ha pagato insieme questi 2 movimenti previsti/)).toBeInTheDocument();
    expect(screen.getByText("Quota fissa")).toBeInTheDocument();
    expect(screen.getByText("Quota spesa")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Aggiungi un movimento atteso/ })).toHaveAttribute("href", "/da-abbinare?conto=a1&operazione=B");
  });
});
