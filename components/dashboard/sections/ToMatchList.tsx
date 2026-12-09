"use client";

import Link from "@/components/common/AppLink";
import { Amount, Badge, Button, Card } from "@monetio/ui";
import { matchBankMovements, rejectBankMatch } from "@/app/actions/bank-matching";
import { useToastAction } from "@/hooks/useToastAction";
import type { MatchBankRow } from "@/lib/data/bank-matching";
import { dateLabel } from "@/lib/domain/dates";

export type ToMatchProposal = { accountName: string; row: MatchBankRow; ids: string[]; labels: string[]; amountCents: number; sure: boolean };

const SEE_ALL = (
  <Link href="/da-abbinare" className="text-sm font-semibold text-brand-ink">
    Vedi tutti
  </Link>
);

/** Homepage "Da abbinare" (#147): one tap to match or reject the best proposals. */
export function ToMatchList({ count, proposals }: { count: number; proposals: ToMatchProposal[] }) {
  const { pending, run } = useToastAction();
  return (
    <Card title="Da abbinare" subtitle="Movimenti della banca che non ho saputo abbinare da solo" action={<span className="flex items-center gap-3"><Badge tone="warning">{count}</Badge>{SEE_ALL}</span>}>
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
      </div>
    </Card>
  );
}
