import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@monetio/ui";
import { markEntryPaid } from "@/app/actions/rules";
import { PayEntryForm } from "./PayEntryForm";

vi.mock("@/app/actions/rules", () => ({ markEntryPaid: vi.fn() }));

const entry = { key: "r:s|2026-12", amountCents: 220000, canConfirm: true, kind: "income" as const, paymentMethod: null, feeCents: 0 };
const option = { id: "bank-1", accountId: "acc", bookedOn: "2026-12-02", amountCents: 246959, description: "Emolumenti ACME", categoryId: null };
const wrap = () => render(<ToastProvider><PayEntryForm entry={entry} today="2026-12-04" onClose={vi.fn()} /></ToastProvider>);

describe("PayEntryForm bank match (#144)", () => {
  it("asks whether the bank already brought the payment and links the chosen movement", async () => {
    const action = vi.mocked(markEntryPaid);
    action.mockResolvedValueOnce({ ok: false, bankMatches: [option] }).mockResolvedValueOnce({ ok: true, message: "Stipendio: collegato al movimento della banca.", done: 1 });
    wrap();
    await userEvent.click(screen.getByRole("button", { name: "Registra" }));
    expect(await screen.findByText("È già arrivato dalla banca?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Emolumenti ACME/ })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Collega" }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    const fd = action.mock.calls[1][2] as FormData;
    expect(fd.get("bankRow")).toBe("bank-1");
  });

  it("records a new movement when the person says no", async () => {
    const action = vi.mocked(markEntryPaid);
    action.mockReset();
    action.mockResolvedValueOnce({ ok: false, bankMatches: [option] }).mockResolvedValueOnce({ ok: true, message: "ok", done: 1 });
    wrap();
    await userEvent.click(screen.getByRole("button", { name: "Registra" }));
    await userEvent.click(await screen.findByRole("button", { name: /registralo come nuovo/ }));
    await userEvent.click(screen.getByRole("button", { name: "Registra" }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    expect((action.mock.calls[1][2] as FormData).get("bankRow")).toBe("none");
  });

  it("sends no choice on the first submit", async () => {
    const action = vi.mocked(markEntryPaid);
    action.mockReset();
    action.mockResolvedValueOnce({ ok: true, message: "ok", done: 1 });
    wrap();
    await userEvent.click(screen.getByRole("button", { name: "Registra" }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect((action.mock.calls[0][2] as FormData).has("bankRow")).toBe(false);
  });
});
