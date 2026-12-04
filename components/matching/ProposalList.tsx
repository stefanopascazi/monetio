"use client";

import { Amount, Badge, Button, Card, EmptyState } from "@monetio/ui";
import { CheckCheck } from "lucide-react";
import { matchBankMovements, rejectBankMatch } from "@/app/actions/bank-matching";
import { useToastAction } from "@/hooks/useToastAction";
import type { AccountMatching } from "@/lib/data/bank-matching";
import { dateLabel } from "@/lib/domain/dates";
import { REASON_LABEL } from "./match-format";

/** Bank movements with the expectations they may pay: "Abbina" or "Non è questo" (#146). */
export function ProposalList({ accounts }: { accounts: AccountMatching[] }) {
  const { pending, run } = useToastAction();
  const items = accounts.flatMap((a) => {
    const rows = new Map(a.rows.map((r) => [r.id, r]));
    const exps = new Map(a.expectations.map((e) => [e.id, e]));
    return a.proposals.flatMap((p) => {
      const row = rows.get(p.rowId);
      return row ? [{ account: a, row, options: p.options.map((o) => ({ ...o, items: o.ids.map((id) => exps.get(id)).filter((e) => !!e) })) }] : [];
    });
  });
  return (
    <Card title="Proposte" subtitle="Movimenti della banca che potrebbero pagare qualcosa che aspettavi" action={items.length ? <Badge tone="warning">{items.length}</Badge> : undefined}>
      {!items.length ? (
        <EmptyState icon={<CheckCheck />} title="Tutto abbinato" description="Nessun movimento della banca in attesa di conferma." />
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map(({ account, row, options }) => (
            <li key={row.id} className="flex flex-col gap-3 rounded-[18px] bg-surface-raised p-4 text-sm">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{row.description}</p>
                  <p className="text-xs text-ink-muted">
                    Banca · {account.accountName} · {dateLabel(row.bookedOn)}
                  </p>
                </div>
                <Amount cents={row.amountCents} showSign />
              </div>
              {options.map((o, i) => {
                const diff = row.amountCents - o.amountCents;
                return (
                  <div key={o.ids.join("+")} className="flex flex-col gap-2 rounded-[14px] border border-border p-3">
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">
                          {o.items.map((e) => e.description).join(" + ")}
                          {o.sure && (
                            <Badge tone="success" className="ml-2">
                              Sicuro
                            </Badge>
                          )}
                        </p>
                        <p className="text-xs text-ink-muted">
                          Previsto {o.items.map((e) => dateLabel(e.bookedOn)).join(", ")}
                          {diff !== 0 && (
                            <>
                              {" "}
                              · differenza <Amount cents={diff} tone="neutral" size="sm" showSign />
                            </>
                          )}
                        </p>
                      </div>
                      <Amount cents={o.amountCents} tone="neutral" showSign />
                    </div>
                    {o.reasons.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {o.reasons.map((r) => (
                          <span key={r} className="rounded-full bg-brand-soft px-2 py-0.5 text-xs text-brand-ink">
                            {REASON_LABEL[r]}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant={i === 0 ? "primary" : "secondary"} disabled={pending} onClick={() => run(() => matchBankMovements([row.id], o.ids))}>
                        Abbina
                      </Button>
                      <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => rejectBankMatch(row.id, o.ids))}>
                        Non è questo
                      </Button>
                    </div>
                  </div>
                );
              })}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
