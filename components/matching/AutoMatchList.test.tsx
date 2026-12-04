import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@monetio/ui";
import { AutoMatchList } from "./AutoMatchList";

const undo = vi.fn(async () => ({ ok: true, message: "Annullato" }));
vi.mock("@/app/actions/bank-matching", () => ({ undoAutoMatch: (...a: unknown[]) => undo(...(a as [])) }));

const match = { accountId: "acc", accountName: "Conto", ref: "b1", matchedAt: "2026-12-04T08:00:00Z", bookedOn: "2026-12-03", description: "Emolumenti", amountCents: 246959, items: [{ id: "s", description: "Stipendio", amountCents: 246959 }] };

describe("AutoMatchList (#146)", () => {
  it("undoes an automatic match after confirming", async () => {
    render(<ToastProvider><AutoMatchList matches={[match]} /></ToastProvider>);
    expect(screen.getByText(/abbinato a Stipendio/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Aggiungi un movimento atteso" })).toHaveAttribute("href", "/da-abbinare?conto=acc&operazione=b1");
    await userEvent.click(screen.getByRole("button", { name: "Annulla" }));
    await userEvent.click(screen.getByRole("button", { name: "Annulla abbinamento" }));
    expect(undo).toHaveBeenCalledWith("acc", "b1");
  });

  it("renders nothing without automatic matches", () => {
    const { container } = render(<AutoMatchList matches={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
