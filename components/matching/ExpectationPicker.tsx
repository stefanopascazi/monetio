"use client";

import { Amount, Button } from "@monetio/ui";
import type { MatchExpectation } from "@/lib/data/bank-matching";
import { expectationMeta, type ManualSummary } from "./match-format";

/** Checklist of expected movements with the live bank / expected / difference summary and a submit. */
export function ExpectationPicker({
  intro,
  expectations,
  picked,
  onToggle,
  summary,
  submitLabel,
  pending,
  onSubmit,
  empty,
}: {
  intro: string;
  expectations: MatchExpectation[];
  picked: ReadonlySet<string>;
  onToggle: (id: string) => void;
  summary: ManualSummary;
  submitLabel: string;
  pending: boolean;
  onSubmit: () => void;
  empty: string;
}) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-ink-muted">{intro}</p>
      {!expectations.length ? (
        <p className="text-sm text-ink-subtle">{empty}</p>
      ) : (
        <ul className="flex max-h-[320px] flex-col gap-1 overflow-y-auto">
          {expectations.map((e) => (
            <li key={e.id}>
              <label className="flex cursor-pointer items-center gap-3 rounded-[12px] px-2 py-2 text-sm hover:bg-surface-sunken has-[:checked]:bg-brand-soft">
                <input type="checkbox" className="size-4 accent-[var(--color-brand)]" checked={picked.has(e.id)} onChange={() => onToggle(e.id)} />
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
          <Button size="sm" disabled={!summary.valid || pending} onClick={onSubmit}>
            {submitLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Set with `id` added or removed. */
export const toggled = (set: ReadonlySet<string>, id: string) => {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
};
