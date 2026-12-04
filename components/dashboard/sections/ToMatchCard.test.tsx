import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@monetio/ui";
import { matchingAccount } from "@/components/matching/fixtures";
import { ToMatchCard } from "./ToMatchCard";

const actions = { matchBankMovements: vi.fn(async () => ({ ok: true, message: "ok" })), rejectBankMatch: vi.fn(async () => ({ ok: true, message: "ok" })) };
vi.mock("@/app/actions/bank-matching", () => ({
  matchBankMovements: (...a: unknown[]) => actions.matchBankMovements(...(a as [])),
  rejectBankMatch: (...a: unknown[]) => actions.rejectBankMatch(...(a as [])),
}));
const data = vi.fn();
vi.mock("@/lib/data/bank-matching", () => ({ loadBankMatching: () => data() }));

const show = async () => render(<ToastProvider>{await ToMatchCard()}</ToastProvider>);

describe("ToMatchCard (#147)", () => {
  it("offers the best proposal with one-tap match and reject", async () => {
    data.mockResolvedValue({ accounts: [matchingAccount()], auto: [], count: 1 });
    await show();
    expect(screen.getByText(/forse Quota fissa \+ Quota spesa/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Vedi tutti" })).toHaveAttribute("href", "/da-abbinare");
    await userEvent.click(screen.getByRole("button", { name: "Abbina" }));
    expect(actions.matchBankMovements).toHaveBeenCalledWith(["row1"], ["fixed", "v:c:share|2026-12"]);
    await userEvent.click(screen.getByRole("button", { name: "Non è questo" }));
    expect(actions.rejectBankMatch).toHaveBeenCalledWith("row1", ["fixed", "v:c:share|2026-12"]);
  });

  it("shows nothing without a bank link or with nothing the sync left to a person", async () => {
    data.mockResolvedValue({ accounts: [matchingAccount({ proposals: [] })], auto: [], count: 0 });
    expect(await ToMatchCard()).toBeNull();
    data.mockResolvedValue({ accounts: [], auto: [], count: 0 });
    expect(await ToMatchCard()).toBeNull();
  });
});
