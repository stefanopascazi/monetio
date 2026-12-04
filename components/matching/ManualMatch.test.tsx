import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@monetio/ui";
import { matchingAccount } from "./fixtures";
import { ManualMatch } from "./ManualMatch";

const match = vi.fn(async () => ({ ok: true, message: "Abbinato" }));
vi.mock("@/app/actions/bank-matching", () => ({ matchBankMovements: (...a: unknown[]) => match(...(a as [])) }));

describe("ManualMatch (#146)", () => {
  it("matches the picked bank movement with the picked expectations, showing the difference first", async () => {
    render(<ToastProvider><ManualMatch accounts={[matchingAccount()]} /></ToastProvider>);
    const button = screen.getByRole("button", { name: "Abbina" });
    expect(button).toBeDisabled();
    await userEvent.click(screen.getByRole("checkbox", { name: /Bonifico cointestato/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /Quota fissa/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /Quota spesa/ }));
    expect(screen.getByText(/Quota fissa cambia della differenza/)).toBeInTheDocument();
    expect(screen.getByText(/scadenza da registrare/)).toBeInTheDocument();
    await userEvent.click(button);
    expect(match).toHaveBeenCalledWith(["row1"], ["fixed", "v:c:share|2026-12"]);
    expect(await screen.findByRole("checkbox", { name: /Quota fissa/ })).not.toBeChecked();
  });

  it("switches account and clears the selection", async () => {
    const other = matchingAccount({ accountId: "acc2", accountName: "Altro", rows: [], expectations: [], proposals: [] });
    render(<ToastProvider><ManualMatch accounts={[matchingAccount(), other]} initialAccountId="acc2" /></ToastProvider>);
    expect(screen.getAllByText("Nessuno negli ultimi due mesi.")).toHaveLength(2);
    await userEvent.selectOptions(screen.getByLabelText("Conto"), "acc");
    expect(screen.getByRole("checkbox", { name: /Bonifico cointestato/ })).not.toBeChecked();
  });
});
