import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@monetio/ui";
import { matchingAccount } from "./fixtures";
import { ProposalList } from "./ProposalList";

const match = vi.fn(async () => ({ ok: true, message: "Abbinato" }));
const reject = vi.fn(async () => ({ ok: true, message: "Ok" }));
vi.mock("@/app/actions/bank-matching", () => ({ matchBankMovements: (...a: unknown[]) => match(...(a as [])), rejectBankMatch: (...a: unknown[]) => reject(...(a as [])) }));

const renderList = (accounts = [matchingAccount()]) => render(<ToastProvider><ProposalList accounts={accounts} /></ToastProvider>);

describe("ProposalList (#146)", () => {
  it("shows the bank movement, what it may pay, the difference and the evidence", () => {
    renderList();
    expect(screen.getByText("Bonifico cointestato")).toBeInTheDocument();
    expect(screen.getByText("Quota fissa + Quota spesa")).toBeInTheDocument();
    expect(screen.getByText(/differenza/)).toBeInTheDocument();
    expect(screen.getByText("Pagamento cumulativo")).toBeInTheDocument();
  });

  it("matches or rejects the option", async () => {
    renderList();
    await userEvent.click(screen.getByRole("button", { name: "Abbina" }));
    expect(match).toHaveBeenCalledWith(["row1"], ["fixed", "v:c:share|2026-12"]);
    await userEvent.click(screen.getByRole("button", { name: "Non è questo" }));
    expect(reject).toHaveBeenCalledWith("row1", ["fixed", "v:c:share|2026-12"]);
  });

  it("edits a proposal: what is taken out is learned as not this one (#146)", async () => {
    renderList();
    await userEvent.click(screen.getByRole("button", { name: "Modifica" }));
    expect(screen.getByRole("checkbox", { name: /Quota fissa/ })).toBeChecked();
    await userEvent.click(screen.getByRole("checkbox", { name: /Quota spesa/ }));
    await userEvent.click(screen.getByRole("button", { name: "Abbina" }));
    expect(match).toHaveBeenLastCalledWith(["row1"], ["fixed"], ["v:c:share|2026-12"]);
  });

  it("says when everything is matched", () => {
    renderList([matchingAccount({ proposals: [] })]);
    expect(screen.getByText("Tutto abbinato")).toBeInTheDocument();
  });
});
