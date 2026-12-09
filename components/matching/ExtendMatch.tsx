"use client";

import Link from "@/components/common/AppLink";
import { useState } from "react";
import { Amount, Card } from "@monetio/ui";
import { extendBankMatch } from "@/app/actions/bank-matching";
import { useToastAction } from "@/hooks/useToastAction";
import type { AutoMatch, MatchExpectation } from "@/lib/data/bank-matching";
import { dateLabel } from "@/lib/domain/dates";
import { ExpectationPicker, toggled } from "./ExpectationPicker";
import { extendSummary, rankExpectations } from "./match-format";

/** Adds expected movements to a bank operation already matched (#146). */
export function ExtendMatch({ operation, expectations, backHref }: { operation: Omit<AutoMatch, "matchedAt">; expectations: MatchExpectation[]; backHref: string }) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const { pending, run } = useToastAction();
  const row = { id: operation.ref, ref: operation.ref, bookedOn: operation.bookedOn, amountCents: operation.amountCents, description: operation.description, categoryId: null };
  const summary = extendSummary(operation.items, expectations.filter((e) => picked.has(e.id)));
  return (
    <Card title="Aggiungi all'abbinamento" subtitle={`${operation.accountName} · ${dateLabel(operation.bookedOn)}`} action={<Link href={backHref} className="text-sm font-semibold text-brand-ink">Chiudi</Link>}>
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-3 text-sm">
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{operation.description}</p>
            <p className="text-xs text-ink-muted">Già abbinato a {operation.items.map((i) => i.description).join(", ")}</p>
          </div>
          <Amount cents={operation.amountCents} showSign />
        </div>
        <ExpectationPicker
          intro="Il movimento della banca copre anche altro? Spunta i movimenti attesi da aggiungere: l'importo della banca resta quello."
          expectations={rankExpectations(row, expectations)}
          picked={picked}
          onToggle={(id) => setPicked((s) => toggled(s, id))}
          summary={summary}
          submitLabel="Aggiungi"
          pending={pending}
          onSubmit={() => run(() => extendBankMatch(operation.accountId, operation.ref, [...picked]), () => setPicked(new Set()))}
          empty={`Nessun altro movimento atteso con lo stesso segno su ${operation.accountName}.`}
        />
      </div>
    </Card>
  );
}
