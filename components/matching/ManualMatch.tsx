"use client";

import { useState } from "react";
import { Amount, Button, Card } from "@monetio/ui";
import { ChevronDown } from "lucide-react";
import { matchBankMovements } from "@/app/actions/bank-matching";
import { useToastAction } from "@/hooks/useToastAction";
import type { AccountMatching, MatchBankRow } from "@/lib/data/bank-matching";
import { dateLabel } from "@/lib/domain/dates";
import { expectationMeta, manualSummary, rankExpectations } from "./match-format";

const toggle = (set: Set<string>, id: string) => {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
};

/** An opened bank movement: tick the expected movements it stands for, see the difference, match. */
function MatchPanel({ account, row, onDone }: { account: AccountMatching; row: MatchBankRow; onDone: () => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const { pending, run } = useToastAction();
  const ranked = rankExpectations(row, account.expectations);
  const summary = manualSummary([row], account.expectations.filter((e) => picked.has(e.id)));
  return (
    <div className="flex flex-col gap-3 px-5 pb-4">
      <p className="text-sm text-ink-muted">
        Questo movimento della banca corrisponde a uno o più movimenti attesi su {account.accountName}? Spuntali: l&apos;importo della banca è quello che conta.
      </p>
      {!ranked.length ? (
        <p className="text-sm text-ink-subtle">Nessun movimento atteso con lo stesso segno su {account.accountName}.</p>
      ) : (
        <ul className="flex max-h-[320px] flex-col gap-1 overflow-y-auto">
          {ranked.map((e) => (
            <li key={e.id}>
              <label className="flex cursor-pointer items-center gap-3 rounded-[12px] px-2 py-2 text-sm hover:bg-surface-sunken has-[:checked]:bg-brand-soft">
                <input type="checkbox" className="size-4 accent-[var(--color-brand)]" checked={picked.has(e.id)} onChange={() => setPicked((s) => toggle(s, e.id))} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{e.description}</span>
                  <span className="block text-xs text-ink-muted">{expectationMeta(e)}</span>
                </span>
                <Amount cents={e.amountCents} tone="neutral" size="sm" showSign />
              </label>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-2 rounded-[14px] bg-surface-sunken p-3 text-sm" aria-live="polite">
        <div className="flex flex-wrap gap-x-6 gap-y-1">
          <span>
            Banca <Amount cents={summary.bankCents} tone="neutral" size="sm" showSign />
          </span>
          <span>
            Attesi <Amount cents={summary.expectedCents} tone="neutral" size="sm" showSign />
          </span>
          <span>
            Differenza <Amount cents={summary.diffCents} tone="neutral" size="sm" showSign />
          </span>
        </div>
        <p className="text-ink-muted">{summary.note}</p>
        <div>
          <Button size="sm" disabled={!summary.valid || pending} onClick={() => run(() => matchBankMovements([row.id], [...picked]), onDone)}>
            Abbina
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Manual matching (#146), account by account: open a bank movement and pick what it stands for. */
export function ManualMatch({ accounts, initialAccountId }: { accounts: AccountMatching[]; initialAccountId?: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const only = accounts.some((a) => a.accountId === initialAccountId) ? initialAccountId : undefined;
  const shown = accounts.filter((a) => (only ? a.accountId === only : a.rows.length > 0));
  return (
    <Card title="Abbina a mano" subtitle="Movimenti arrivati dalla banca e non ancora collegati a qualcosa che aspettavi" padding="none">
      {!shown.some((a) => a.rows.length) ? (
        <p className="px-5 pb-5 text-sm text-ink-subtle">Nessun movimento della banca da abbinare negli ultimi due mesi.</p>
      ) : (
        shown.map((account) => (
          <section key={account.accountId} aria-label={account.accountName}>
            <h3 className="bg-surface-sunken px-5 py-2 text-sm font-semibold text-ink-muted">{account.accountName}</h3>
            <ul className="flex flex-col divide-y divide-border">
              {account.rows.map((row) => {
                const isOpen = open === row.id;
                return (
                  <li key={row.id}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      className="flex w-full items-center gap-3 px-5 py-3 text-left text-sm hover:bg-surface-sunken"
                      onClick={() => setOpen(isOpen ? null : row.id)}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{row.description}</span>
                        <span className="block text-xs text-ink-muted">{dateLabel(row.bookedOn)}</span>
                      </span>
                      <Amount cents={row.amountCents} showSign />
                      <ChevronDown className={`size-4 shrink-0 transition-transform ${isOpen ? "rotate-180" : ""}`} aria-hidden />
                    </button>
                    {isOpen && <MatchPanel key={row.id} account={account} row={row} onDone={() => setOpen(null)} />}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </Card>
  );
}
