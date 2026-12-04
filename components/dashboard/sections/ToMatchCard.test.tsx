import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@monetio/ui";
import { matchingAccount } from "@/components/matching/fixtures";
import type { AutoMatch } from "@/lib/data/bank-matching";
import { ToMatchCard } from "./ToMatchCard";

const actions = { matchBankMovements: vi.fn(async () => ({ ok: true, message: "ok" })), rejectBankMatch: vi.fn(async () => ({ ok: true, message: "ok" })), undoAutoMatch: vi.fn(async () => ({ ok: true, message: "ok" })) };
vi.mock("@/app/actions/bank-matching", () => ({
  matchBankMovements: (...a: unknown[]) => actions.matchBankMovements(...(a as [])),
  rejectBankMatch: (...a: unknown[]) => actions.rejectBankMatch(...(a as [])),
  undoAutoMatch: (...a: unknown[]) => actions.undoAutoMatch(...(a as [])),
}));
const data = vi.fn();
vi.mock("@/lib/data/bank-matching", () => ({ loadBankMatching: () => data() }));

const auto = (matchedAt: string): AutoMatch => ({ accountId: "acc", accountName: "Conto", ref: "b9", matchedAt, bookedOn: "2026-12-03", description: "Emolumenti", amountCents: 246959, items: [{ id: "s", description: "Stipendio", amountCents: 246959 }] });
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

  it("lists only today's automatic matches, undoable", async () => {
    data.mockResolvedValue({ accounts: [matchingAccount({ proposals: [] })], auto: [auto(new Date().toISOString()), { ...auto("2026-01-01T10:00:00Z"), ref: "old", description: "Vecchio" }], count: 0 });
    await show();
    expect(screen.getByText("Emolumenti")).toBeInTheDocument();
    expect(screen.queryByText("Vecchio")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Annulla" }));
    await userEvent.click(screen.getByRole("button", { name: "Annulla abbinamento" }));
    expect(actions.undoAutoMatch).toHaveBeenCalledWith("acc", "b9");
  });

  it("shrinks to a line when everything is matched, and disappears without bank-fed accounts", async () => {
    data.mockResolvedValue({ accounts: [matchingAccount({ proposals: [] })], auto: [], count: 0 });
    const { unmount } = await show();
    expect(screen.getByRole("link", { name: /Tutto abbinato/ })).toBeInTheDocument();
    unmount();
    data.mockResolvedValue({ accounts: [], auto: [], count: 0 });
    expect(await ToMatchCard()).toBeNull();
  });
});
