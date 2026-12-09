"use client";

import Link from "@/components/common/AppLink";
import { Amount, Card, InlineConfirm } from "@monetio/ui";
import { undoAutoMatch } from "@/app/actions/bank-matching";
import { useToastAction } from "@/hooks/useToastAction";
import type { AutoMatch } from "@/lib/data/bank-matching";
import { AUTO_MATCH_DAYS } from "@/lib/data/bank-matching-config";
import { dateLabel } from "@/lib/domain/dates";
import { extendHref } from "./match-links";

/** What the sync matched on its own lately, each undoable (#146). Hidden when there is nothing. */
export function AutoMatchList({ matches }: { matches: AutoMatch[] }) {
  const { run } = useToastAction();
  if (!matches.length) return null;
  return (
    <Card title="Abbinati in automatico" subtitle={`Ultimi ${AUTO_MATCH_DAYS} giorni: se uno è sbagliato, annullalo e non verrà riproposto`}>
      <ul className="flex flex-col gap-2">
        {matches.map((m) => (
          <li key={`${m.accountId}:${m.ref}`} className="flex flex-col gap-2 rounded-[14px] bg-surface-raised p-3 text-sm">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{m.description}</p>
                <p className="text-xs text-ink-muted">
                  {m.accountName} · {dateLabel(m.bookedOn)} · abbinato a {m.items.map((i) => i.description).join(", ")}
                </p>
              </div>
              <Amount cents={m.amountCents} showSign />
            </div>
            <Link href={extendHref(m.accountId, m.ref)} scroll={false} className="self-start text-sm font-semibold text-brand-ink">
              Aggiungi un movimento atteso
            </Link>
            <InlineConfirm
              triggerLabel="Annulla"
              tone="neutral"
              className="self-start"
              message="Il movimento della banca torna da solo, i previsti come prima."
              confirmLabel="Annulla abbinamento"
              cancelLabel="Lascia"
              onConfirm={() => run(() => undoAutoMatch(m.accountId, m.ref))}
            />
          </li>
        ))}
      </ul>
    </Card>
  );
}
