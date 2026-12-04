import { loadBankMatching } from "@/lib/data/bank-matching";
import { ToMatchList, type ToMatchProposal } from "./ToMatchList";

/** Proposals shown on the homepage: the rest is on the page. */
export const HOME_PROPOSALS = 3;

/**
 * Homepage "Da abbinare" (#147): only the proposals the sync could not settle on its own (automatic
 * matches stay on the page). Nothing without a bank link or with nothing to confirm.
 */
export async function ToMatchCard() {
  const { accounts, count } = await loadBankMatching();
  if (!accounts.length || !count) return null;
  const proposals: ToMatchProposal[] = accounts.flatMap((a) => {
    const rows = new Map(a.rows.map((r) => [r.id, r]));
    const exps = new Map(a.expectations.map((e) => [e.id, e]));
    return a.proposals.flatMap((p) => {
      const row = rows.get(p.rowId);
      const best = p.options[0];
      if (!row || !best) return [];
      const items = best.ids.map((id) => exps.get(id)).filter((e) => !!e);
      return [{ accountName: a.accountName, row, ids: best.ids, labels: items.map((e) => e.description), amountCents: best.amountCents, sure: best.sure }];
    });
  });
  proposals.sort((a, b) => b.row.bookedOn.localeCompare(a.row.bookedOn) || a.row.id.localeCompare(b.row.id));
  return <ToMatchList count={count} proposals={proposals.slice(0, HOME_PROPOSALS)} />;
}
