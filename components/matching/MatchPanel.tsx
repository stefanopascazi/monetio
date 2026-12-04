"use client";

import { useState } from "react";
import { matchBankMovements } from "@/app/actions/bank-matching";
import { useToastAction } from "@/hooks/useToastAction";
import type { AccountMatching, MatchBankRow } from "@/lib/data/bank-matching";
import { ExpectationPicker, toggled } from "./ExpectationPicker";
import { manualSummary, rankExpectations } from "./match-format";

/**
 * A bank movement opened for matching: tick the expected movements it stands for, see the difference,
 * match. With `proposed` (editing a proposal) they start ticked, and those taken out are learned as
 * "not this one".
 */
export function MatchPanel({ account, row, proposed = [], onDone }: { account: AccountMatching; row: MatchBankRow; proposed?: string[]; onDone: () => void }) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set(proposed));
  const { pending, run } = useToastAction();
  const ranked = rankExpectations(row, account.expectations);
  // Proposed items first, in the order the proposal gave them.
  const ordered = [...proposed.flatMap((id) => ranked.filter((e) => e.id === id)), ...ranked.filter((e) => !proposed.includes(e.id))];
  const summary = manualSummary([row], account.expectations.filter((e) => picked.has(e.id)));
  const removed = proposed.filter((id) => !picked.has(id));
  return (
    <ExpectationPicker
      intro={`Questo movimento della banca corrisponde a uno o più movimenti attesi su ${account.accountName}? Spuntali: l'importo della banca è quello che conta.`}
      expectations={ordered}
      picked={picked}
      onToggle={(id) => setPicked((s) => toggled(s, id))}
      summary={summary}
      submitLabel="Abbina"
      pending={pending}
      onSubmit={() => run(() => matchBankMovements([row.id], [...picked], removed), onDone)}
      empty={`Nessun movimento atteso con lo stesso segno su ${account.accountName}.`}
    />
  );
}
