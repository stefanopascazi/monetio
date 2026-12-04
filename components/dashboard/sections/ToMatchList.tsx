"use client";

import Link from "next/link";
import { Amount, Badge, Button, Card, InlineConfirm } from "@monetio/ui";
import { CheckCheck } from "lucide-react";
import { matchBankMovements, rejectBankMatch, undoAutoMatch } from "@/app/actions/bank-matching";
import { useToastAction } from "@/hooks/useToastAction";
import type { AutoMatch, MatchBankRow } from "@/lib/data/bank-matching";
import { dateLabel } from "@/lib/domain/dates";

export type ToMatchProposal = { accountName: string; row: MatchBankRow; ids: string[]; labels: string[]; amountCents: number; sure: boolean };

const SEE_ALL = (
  <Link href="/da-abbinare" className="text-sm font-semibold text-brand-ink">
    Vedi tutti
  </Link>
);

/** Homepage "Da abbinare" (#147): one tap to match or reject the best proposal, undo for today's automatic matches. */
export function ToMatchList({ count, proposals, auto }: { count: number; proposals: ToMatchProposal[]; auto: AutoMatch[] }) {
  const { pending, run } = useToastAction();
  if (!count && !auto.length)
    return (
      <Link href="/da-abbinare" className="flex items-center gap-2 rounded-[18px] bg-brand-soft px-4 py-3 text-sm font-semibold text-brand-ink">
        <CheckCheck className="size-4" aria-hidden />
        Tutto abbinato: i movimenti della banca tornano con quello che aspettavi.
      </Link>
    );
  return (
    <Card title="Da abbinare" subtitle="Movimenti della banca da confermare" action={<span className="flex items-center gap-3">{count > 0 && <Badge tone="warning">{count}</Badge>}{SEE_ALL}</span>}>
      <div className="flex flex-col gap-3">
        {proposals.map((p) => {
          const diff = p.row.amountCents - p.amountCents;
          return (
            <div key={p.row.id} className="flex flex-col gap-2 rounded-[14px] bg-surface-raised p-3 text-sm">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{p.row.description}</p>
                  <p className="text-xs text-ink-muted">
                    {p.accountName} · {dateLabel(p.row.bookedOn)} · forse {p.labels.join(" + ")}
                    {diff !== 0 && (
                      <>
                        {" "}
                        (differenza <Amount cents={diff} tone="neutral" size="sm" showSign />)
                      </>
                    )}
                  </p>
                </div>
                <Amount cents={p.row.amountCents} showSign />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={pending} onClick={() => run(() => matchBankMovements([p.row.id], p.ids))}>
                  Abbina
                </Button>
                <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => rejectBankMatch(p.row.id, p.ids))}>
                  Non è questo
                </Button>
              </div>
            </div>
          );
        })}
        {auto.length > 0 && (
          <div className="flex flex-col gap-2">
            <p className="text-sm font-semibold text-ink-muted">Abbinati oggi in automatico</p>
            {auto.map((m) => (
              <div key={`${m.accountId}:${m.ref}`} className="flex flex-col gap-2 rounded-[14px] bg-surface-raised p-3 text-sm">
                <div className="flex items-start gap-3">
                  <p className="min-w-0 flex-1 truncate">
                    <span className="font-semibold">{m.description}</span>
                    <span className="block text-xs text-ink-muted">
                      {m.accountName} · abbinato a {m.items.map((i) => i.description).join(", ")}
                    </span>
                  </p>
                  <Amount cents={m.amountCents} showSign />
                </div>
                <InlineConfirm
                  triggerLabel="Annulla"
                  tone="neutral"
                  className="self-start"
                  message="Il movimento della banca torna da solo, i previsti come prima."
                  confirmLabel="Annulla abbinamento"
                  cancelLabel="Lascia"
                  onConfirm={() => run(() => undoAutoMatch(m.accountId, m.ref))}
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}
