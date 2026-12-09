"use client";

import Link from "@/components/common/AppLink";
import type { NamedRef } from "@/components/common/options";
import { extendHref } from "@/components/matching/match-links";
import type { TxnView } from "@/lib/data/views";
import { executionNote } from "@/lib/data/views";
import { TransactionList } from "./TransactionList";

/** Inside a bank operation (#144): the bank's data and the expectations it paid, each editable. */
export function BankOperationDetails({ t, accounts, categories }: { t: TxnView; accounts: NamedRef[]; categories: NamedRef[] }) {
  const items = t.bankItems ?? [];
  return (
    <div className="flex flex-col gap-3 pb-2">
      <p className="px-1 text-sm text-ink-muted">
        Movimento della banca{t.bankBookedOn ? `, ${executionNote(t.bookedOn, t.bankBookedOn)}` : "."} {items.length === 1 ? "Ha confermato questo movimento previsto:" : `Ha pagato insieme questi ${items.length} movimenti previsti:`}
      </p>
      <div className="overflow-hidden rounded-[18px] border border-border">
        <TransactionList items={items} accounts={accounts} categories={categories} showAccount={false} />
      </div>
      {t.bankOperationRef && (
        <Link href={extendHref(t.accountId, t.bankOperationRef)} className="self-start px-1 text-sm font-semibold text-brand-ink">
          Copre anche altro? Aggiungi un movimento atteso
        </Link>
      )}
    </div>
  );
}
