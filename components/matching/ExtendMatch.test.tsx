import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@monetio/ui";
import { ExtendMatch } from "./ExtendMatch";

const extend = vi.fn(async () => ({ ok: true, message: "Aggiunto" }));
vi.mock("@/app/actions/bank-matching", () => ({ extendBankMatch: (...a: unknown[]) => extend(...(a as [])) }));

const operation = { accountId: "trade", accountName: "Trade", ref: "b1", bookedOn: "2026-12-04", description: "Ricarica conto", amountCents: 55000, items: [{ id: "est", description: "Trasferimento su trade", amountCents: 55000 }] };
const savings = { id: "sav", bookedOn: "2026-12-03", amountCents: 5000, description: "Risparmio Giulia", virtual: false, kind: "planned" as const, counterpartName: "Conto Ste" };

describe("ExtendMatch (#146)", () => {
  it("adds an expected movement to the operation, telling which one gives up the share", async () => {
    render(<ToastProvider><ExtendMatch operation={operation} expectations={[savings]} backHref="/da-abbinare" /></ToastProvider>);
    expect(screen.getByText(/Già abbinato a Trasferimento su trade/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: /Risparmio Giulia/ }));
    expect(screen.getByText(/Trasferimento su trade scende a 500,00/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Aggiungi" }));
    expect(extend).toHaveBeenCalledWith("trade", "b1", ["sav"]);
  });
});
