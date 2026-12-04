"use client";

import { useState } from "react";
import { Amount, Button, Card, Select } from "@monetio/ui";
import { matchBankMovements } from "@/app/actions/bank-matching";
import { useToastAction } from "@/hooks/useToastAction";
import type { AccountMatching } from "@/lib/data/bank-matching";
import { dateLabel } from "@/lib/domain/dates";
import { manualSummary } from "./match-format";

type Item = { id: string; description: string; bookedOn: string; amountCents: number; hint?: string };

function PickList({ title, items, selected, onToggle }: { title: string; items: Item[]; selected: Set<string>; onToggle: (id: string) => void }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-2 text-sm font-semibold text-ink-muted">{title}</legend>
      {!items.length && <p className="text-sm text-ink-subtle">Nessuno negli ultimi due mesi.</p>}
      <ul className="flex max-h-[420px] flex-col gap-1 overflow-y-auto">
        {items.map((i) => (
          <li key={i.id}>
            <label className="flex cursor-pointer items-center gap-3 rounded-[12px] px-2 py-2 text-sm hover:bg-surface-sunken has-[:checked]:bg-brand-soft">
              <input type="checkbox" className="size-4 accent-[var(--color-brand)]" checked={selected.has(i.id)} onChange={() => onToggle(i.id)} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{i.description}</span>
                <span className="block text-xs text-ink-muted">
                  {dateLabel(i.bookedOn)}
                  {i.hint ? ` · ${i.hint}` : ""}
                </span>
              </span>
              <Amount cents={i.amountCents} tone="neutral" size="sm" showSign />
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

const toggle = (set: Set<string>, id: string) => {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
};

/** Pick bank movements and expectations of one account and match them, with the live difference (#146). */
export function ManualMatch({ accounts, initialAccountId }: { accounts: AccountMatching[]; initialAccountId?: string }) {
  const [accountId, setAccountId] = useState(accounts.some((a) => a.accountId === initialAccountId) ? initialAccountId! : accounts[0]?.accountId);
  const [rows, setRows] = useState<Set<string>>(new Set());
  const [exps, setExps] = useState<Set<string>>(new Set());
  const { pending, run } = useToastAction();
  const account = accounts.find((a) => a.accountId === accountId);
  if (!account) return null;
  const pickedRows = account.rows.filter((r) => rows.has(r.id));
  const pickedExps = account.expectations.filter((e) => exps.has(e.id));
  const summary = manualSummary(pickedRows, pickedExps);
  const reset = () => {
    setRows(new Set());
    setExps(new Set());
  };
  return (
    <Card title="Abbina a mano" subtitle="Un movimento della banca con uno o più previsti, oppure più movimenti della banca con un previsto">
      <div className="flex flex-col gap-4">
        {accounts.length > 1 && (
          <Select
            label="Conto"
            value={account.accountId}
            options={accounts.map((a) => ({ value: a.accountId, label: a.accountName }))}
            onChange={(e) => {
              setAccountId(e.target.value);
              reset();
            }}
          />
        )}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <PickList title="Movimenti della banca" items={account.rows} selected={rows} onToggle={(id) => setRows((s) => toggle(s, id))} />
          <PickList
            title="Previsti"
            items={account.expectations.map((e) => ({ ...e, hint: e.virtual ? "scadenza da registrare" : undefined }))}
            selected={exps}
            onToggle={(id) => setExps((s) => toggle(s, id))}
          />
        </div>
        <div className="flex flex-col gap-3 rounded-[14px] bg-surface-sunken p-3 text-sm" aria-live="polite">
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
            <Button size="sm" disabled={!summary.valid || pending} onClick={() => run(() => matchBankMovements([...rows], [...exps]), reset)}>
              Abbina
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}
