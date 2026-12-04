"use client";

import { useState } from "react";
import { AmountInput, Button, TextField } from "@monetio/ui";
import { markEntryPaid } from "@/app/actions/rules";
import { FormMessage } from "@/components/common/FormMessage";
import { FeeInput } from "@/components/payments/FeeInput";
import { useFormAction } from "@/hooks/useFormAction";
import { FEE_SOURCE_LABEL, feeSource } from "@/lib/domain/fees";
import { BankMatchChoice, NEW_MOVEMENT } from "./BankMatchChoice";
import type { DueView } from "./DueList";

/** Inline confirmation of a deadline with the actual amount, date and (bonifico/CBill/transfer) fee. */
export function PayEntryForm({ entry, today, onClose }: {
  entry: Pick<DueView, "key" | "amountCents" | "canConfirm" | "kind" | "paymentMethod" | "feeCents">;
  today: string;
  onClose: () => void;
}) {
  const [amount, setAmount] = useState<number | null>(Math.abs(entry.amountCents));
  const [fee, setFee] = useState<number | null>(entry.feeCents || null);
  const { state, pending, onSubmit, error } = useFormAction(markEntryPaid.bind(null, entry.key), onClose);
  // Bank movements the server found for this payment: the first one is suggested.
  const matches = state.bankMatches ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  const bankRow = matches.length ? (picked && (picked === NEW_MOVEMENT || matches.some((m) => m.id === picked)) ? picked : matches[0].id) : null;
  // Only rule occurrences carry a fee (contributions are computed transfers).
  const source = entry.canConfirm ? feeSource(entry.kind, entry.paymentMethod) : null;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(e);
      }}
      className="mx-4 mb-4 grid grid-cols-1 gap-3 rounded-[22px] bg-surface-raised p-4 sm:grid-cols-[1fr_auto] sm:items-end"
    >
      <FormMessage state={state} />
      <input type="hidden" name="amountCents" value={amount ?? ""} />
      {bankRow !== null && <input type="hidden" name="bankRow" value={bankRow} />}
      <div className="sm:col-span-2">
        <AmountInput label="Importo effettivo" kind={entry.amountCents >= 0 ? "income" : "expense"} valueCents={amount} onValueChange={setAmount} error={error("amountCents")} />
      </div>
      <TextField name="bookedOn" type="date" label="Pagato il" defaultValue={today} error={error("bookedOn")} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Annulla
        </Button>
        <Button type="submit" loading={pending} disabled={!amount}>
          {bankRow && bankRow !== NEW_MOVEMENT ? "Collega" : "Registra"}
        </Button>
      </div>
      {matches.length > 0 && bankRow !== null && <BankMatchChoice options={matches} value={bankRow} onChange={setPicked} />}
      {source && (
        <div className="sm:col-span-2">
          <FeeInput valueCents={fee} onValueChange={setFee} hint={`${FEE_SOURCE_LABEL[source]}: le spese diventano un movimento separato`} error={error("feeCents")} />
        </div>
      )}
    </form>
  );
}
