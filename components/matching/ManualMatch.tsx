"use client";

import { useState } from "react";
import { Amount, Button, Card } from "@monetio/ui";
import { ChevronDown } from "lucide-react";
import { matchBankMovements } from "@/app/actions/bank-matching";
import { useToastAction } from "@/hooks/useToastAction";
import type { AccountMatching } from "@/lib/data/bank-matching";
import { dateLabel } from "@/lib/domain/dates";
import { manualSummary, rankExpectations } from "./match-format";

type Item = { id: string; description: string; bookedOn: string; amountCents: number; hint?: string };

function CheckRow({ item, checked, onToggle }: { item: Item; checked: boolean; onToggle: () => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-3 rounded-[12px] px-2 py-2 text-sm hover:bg-surface-sunken has-[:checked]:bg-brand-soft">
      <input type="checkbox" className="size-4 accent-[var(--color-brand)]" checked={checked} onChange={onToggle} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{item.description}</span>
        <span className="block text-xs text-ink-muted">
          {dateLabel(item.bookedOn)}
          {item.hint ? ` · ${item.hint}` : ""}
        </span>
      </span>
      <Amount cents={item.amountCents} tone="neutral" size="sm" showSign />
    </label>
  );
}

const toggle = (set: Set<string>, id: string) => {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
};

/** One bank movement, opened: what it pays, picked from the account's expectations closest in amount. */
function MatchPanel({ account, rowId, onDone }: { account: AccountMatching; rowId: string; onDone: () => void }) {
  const [exps, setExps] = useState<Set<string>>(new Set());
  const [extra, setExtra] = useState<Set<string>>(new Set());
  const [split, setSplit] = useState(false);
  const { pending, run } = useToastAction();
  const row = account.rows.find((r) => r.id === rowId)!;
  const ranked = rankExpectations(row, account.expectations);
  const others = account.rows.filter((r) => r.id !== row.id && Math.sign(r.amountCents) === Math.sign(row.amountCents));
  const picked = [row, ...others.filter((r) => extra.has(r.id))];
  const summary = manualSummary(picked, account.expectations.filter((e) => exps.has(e.id)));
  return (
    <div className="flex flex-col gap-3 px-3 pb-3">
      <p className="text-sm font-semibold text-ink-muted">Cosa paga questo movimento?</p>
      {!ranked.length ? (
        <p className="text-sm text-ink-subtle">Nessun movimento previsto compatibile su {account.accountName}.</p>
      ) : (
        <div className="flex max-h-[320px] flex-col gap-1 overflow-y-auto">
          {ranked.map((e) => (
            <CheckRow key={e.id} item={{ ...e, hint: e.virtual ? "scadenza da registrare" : undefined }} checked={exps.has(e.id)} onToggle={() => setExps((s) => toggle(s, e.id))} />
          ))}
        </div>
      )}
      {others.length > 0 &&
        (split ? (
          <div className="flex flex-col gap-1">
            <p className="text-sm font-semibold text-ink-muted">Altri pagamenti dello stesso previsto</p>
            {others.map((r) => (
              <CheckRow key={r.id} item={r} checked={extra.has(r.id)} onToggle={() => setExtra((s) => toggle(s, r.id))} />
            ))}
          </div>
        ) : (
          <button type="button" className="self-start text-sm font-semibold text-brand-ink" onClick={() => setSplit(true)}>
            Pagato in più volte? Aggiungi gli altri movimenti della banca
          </button>
        ))}
      <div className="flex flex-col gap-2 rounded-[14px] bg-surface-sunken p-3 text-sm" aria-live="polite">
        <div className="flex flex-wrap gap-x-6 gap-y-1">
          <span>
            Banca <Amount cents={summary.bankCents} tone="neutral" size="sm" showSign />
          </span>
          <span>
            Previsti <Amount cents={summary.expectedCents} tone="neutral" size="sm" showSign />
          </span>
          <span>
            Differenza <Amount cents={summary.diffCents} tone="neutral" size="sm" showSign />
          </span>
        </div>
        <p className="text-ink-muted">{summary.note}</p>
        <div>
          <Button size="sm" disabled={!summary.valid || pending} onClick={() => run(() => matchBankMovements(picked.map((r) => r.id), [...exps]), onDone)}>
            Abbina
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Manual matching (#146): open a bank movement, tick what it pays, check the difference, match. */
export function ManualMatch({ accounts, initialAccountId }: { accounts: AccountMatching[]; initialAccountId?: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const rows = accounts
    .filter((a) => !initialAccountId || !accounts.some((x) => x.accountId === initialAccountId) || a.accountId === initialAccountId)
    .flatMap((a) => a.rows.map((r) => ({ account: a, row: r })))
    .sort((a, b) => b.row.bookedOn.localeCompare(a.row.bookedOn) || a.row.id.localeCompare(b.row.id));
  return (
    <Card title="Abbina a mano" subtitle="Apri un movimento della banca e scegli cosa paga" padding="none">
      {!rows.length ? (
        <p className="px-5 pb-5 text-sm text-ink-subtle">Nessun movimento della banca da abbinare negli ultimi due mesi.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {rows.map(({ account, row }) => {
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
                    <span className="block text-xs text-ink-muted">
                      {account.accountName} · {dateLabel(row.bookedOn)}
                    </span>
                  </span>
                  <Amount cents={row.amountCents} showSign />
                  <ChevronDown className={`size-4 shrink-0 transition-transform ${isOpen ? "rotate-180" : ""}`} aria-hidden />
                </button>
                {isOpen && <MatchPanel key={row.id} account={account} rowId={row.id} onDone={() => setOpen(null)} />}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
