"use client";

import { Chip, formatMoney, formatShortDate } from "@monetio/ui";
import type { BankRowOption } from "@/lib/banking/reconcile/manual";

/** Value of the "record as new" choice. */
export const NEW_MOVEMENT = "none";

/**
 * Asks whether a payment being recorded is a movement the bank already brought (#144).
 * One choice at a time: a bank movement, or a new movement.
 */
export function BankMatchChoice({ options, value, onChange }: { options: BankRowOption[]; value: string; onChange: (value: string) => void }) {
  return (
    <fieldset className="sm:col-span-2 grid gap-2">
      <legend className="mb-1 text-sm font-medium">È già arrivato dalla banca?</legend>
      <p className="text-sm text-text-muted">Collegandolo non viene registrato due volte: resta l&apos;importo della banca.</p>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <Chip key={o.id} selected={value === o.id} onSelectedChange={() => onChange(o.id)}>
            {formatShortDate(o.bookedOn)} · {formatMoney(o.amountCents)} · {o.description.slice(0, 40)}
          </Chip>
        ))}
        <Chip selected={value === NEW_MOVEMENT} onSelectedChange={() => onChange(NEW_MOVEMENT)}>
          No, registralo come nuovo
        </Chip>
      </div>
    </fieldset>
  );
}
