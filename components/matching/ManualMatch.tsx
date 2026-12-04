"use client";

import { useState } from "react";
import { Amount, Card } from "@monetio/ui";
import { ChevronDown } from "lucide-react";
import type { AccountMatching } from "@/lib/data/bank-matching";
import { dateLabel } from "@/lib/domain/dates";
import { MatchPanel } from "./MatchPanel";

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
                    {isOpen && (
                      <div className="px-5 pb-4">
                        <MatchPanel key={row.id} account={account} row={row} onDone={() => setOpen(null)} />
                      </div>
                    )}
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
