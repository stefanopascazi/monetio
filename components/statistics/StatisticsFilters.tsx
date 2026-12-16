"use client";

import { useRouter } from "next/navigation";
import { SegmentedControl } from "@monetio/ui";
import { AccountFilter } from "@/components/common/AccountFilter";
import { withQuery } from "@/lib/data/params";
import { type Period, PERIODS } from "./params";

export interface StatisticsFiltersProps {
  accounts: { id: string; name: string }[];
  /** Selected accounts; empty = all. */
  accountIds: string[];
  period: Period;
}

/** Accounts and period of the statistics, kept in the URL so the page can be shared and reloaded. */
export function StatisticsFilters({ accounts, accountIds, period }: StatisticsFiltersProps) {
  const router = useRouter();
  const go = (conto: string[], mesi: Period) => router.push(withQuery("/analisi/statistiche", { conto, mesi: mesi === "6" ? undefined : mesi }), { scroll: false });
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <AccountFilter accounts={accounts} value={accountIds} onChange={(ids) => go(ids, period)} />
      <SegmentedControl<Period> aria-label="Periodo" size="sm" value={period} onChange={(v) => go(accountIds, v)} options={PERIODS.map((p) => ({ value: p.value, label: p.label }))} />
    </div>
  );
}
