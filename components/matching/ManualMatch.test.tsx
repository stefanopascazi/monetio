import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@monetio/ui";
import { matchingAccount } from "./fixtures";
import { ManualMatch } from "./ManualMatch";

const match = vi.fn(async () => ({ ok: true, message: "Abbinato" }));
vi.mock("@/app/actions/bank-matching", () => ({ matchBankMovements: (...a: unknown[]) => match(...(a as [])) }));

describe("ManualMatch (#146)", () => {
  it("opens a bank movement and matches the expected movements picked, showing the difference first", async () => {
    render(<ToastProvider><ManualMatch accounts={[matchingAccount()]} /></ToastProvider>);
    expect(screen.getByRole("region", { name: "Conto" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Bonifico cointestato/ }));
    const button = screen.getByRole("button", { name: "Abbina" });
    expect(button).toBeDisabled();
    await userEvent.click(screen.getByRole("checkbox", { name: /Quota fissa/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /Quota spesa/ }));
    expect(screen.getByText(/la differenza va su Quota fissa/)).toBeInTheDocument();
    expect(screen.getByText(/Quota · giroconto verso Cointestato/)).toBeInTheDocument();
    await userEvent.click(button);
    expect(match).toHaveBeenCalledWith(["row1"], ["fixed", "v:c:share|2026-12"], []);
    expect(await screen.findByRole("button", { name: /Bonifico cointestato/ })).toHaveAttribute("aria-expanded", "false");
  });

  it("shows only the account asked for, and hides accounts with nothing to match", () => {
    const other = matchingAccount({ accountId: "acc2", accountName: "Altro", rows: [{ id: "x", ref: "x", bookedOn: "2026-12-01", amountCents: -1, description: "Altro movimento", categoryId: null }] });
    const empty = matchingAccount({ accountId: "acc3", accountName: "Vuoto", rows: [] });
    const { unmount } = render(<ToastProvider><ManualMatch accounts={[matchingAccount(), other]} initialAccountId="acc2" /></ToastProvider>);
    expect(screen.getByText("Altro movimento")).toBeInTheDocument();
    expect(screen.queryByText("Bonifico cointestato")).toBeNull();
    unmount();
    render(<ToastProvider><ManualMatch accounts={[matchingAccount(), empty]} /></ToastProvider>);
    expect(screen.queryByRole("region", { name: "Vuoto" })).toBeNull();
  });
});
