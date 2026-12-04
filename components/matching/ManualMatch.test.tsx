import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@monetio/ui";
import { matchingAccount } from "./fixtures";
import { ManualMatch } from "./ManualMatch";

const match = vi.fn(async () => ({ ok: true, message: "Abbinato" }));
vi.mock("@/app/actions/bank-matching", () => ({ matchBankMovements: (...a: unknown[]) => match(...(a as [])) }));

describe("ManualMatch (#146)", () => {
  it("opens a bank movement and matches what it pays, showing the difference first", async () => {
    render(<ToastProvider><ManualMatch accounts={[matchingAccount()]} /></ToastProvider>);
    await userEvent.click(screen.getByRole("button", { name: /Bonifico cointestato/ }));
    const button = screen.getByRole("button", { name: "Abbina" });
    expect(button).toBeDisabled();
    await userEvent.click(screen.getByRole("checkbox", { name: /Quota fissa/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /Quota spesa/ }));
    expect(screen.getByText(/Quota fissa cambia della differenza/)).toBeInTheDocument();
    expect(screen.getByText(/scadenza da registrare/)).toBeInTheDocument();
    await userEvent.click(button);
    expect(match).toHaveBeenCalledWith(["row1"], ["fixed", "v:c:share|2026-12"]);
    expect(await screen.findByRole("button", { name: /Bonifico cointestato/ })).toHaveAttribute("aria-expanded", "false");
  });

  it("adds other payments of the same expectation on request", async () => {
    const acc = matchingAccount({ rows: [...matchingAccount().rows, { id: "row2", ref: "b2", bookedOn: "2026-12-04", amountCents: -500, description: "Saldo quota", categoryId: null }] });
    render(<ToastProvider><ManualMatch accounts={[acc]} /></ToastProvider>);
    await userEvent.click(screen.getByRole("button", { name: /Bonifico cointestato/ }));
    await userEvent.click(screen.getByRole("button", { name: /Pagato in più volte/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /Saldo quota/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /Quota fissa/ }));
    await userEvent.click(screen.getByRole("button", { name: "Abbina" }));
    expect(match).toHaveBeenLastCalledWith(["row1", "row2"], ["fixed"]);
  });

  it("shows only the account asked for, when given", () => {
    const other = matchingAccount({ accountId: "acc2", accountName: "Altro", rows: [{ id: "x", ref: "x", bookedOn: "2026-12-01", amountCents: -1, description: "Altro movimento", categoryId: null }] });
    render(<ToastProvider><ManualMatch accounts={[matchingAccount(), other]} initialAccountId="acc2" /></ToastProvider>);
    expect(screen.getByText("Altro movimento")).toBeInTheDocument();
    expect(screen.queryByText("Bonifico cointestato")).toBeNull();
  });
});
