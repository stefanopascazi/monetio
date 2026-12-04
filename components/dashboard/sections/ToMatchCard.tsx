import { loadBankMatching } from "@/lib/data/bank-matching";
import { todayISO } from "@/lib/domain/dates";
import { ToMatchList, type ToMatchProposal } from "./ToMatchList";

/** Proposals shown on the homepage: the rest is on the page. */
export const HOME_PROPOSALS = 3;

/**
 * First thing on the homepage (#147): bank movements waiting for a match and today's automatic matches.
 * A short "Tutto abbinato" line when nothing is open; nothing without bank-fed accounts.
 */
export async function ToMatchCard() {
  const { accounts, auto, count } = await loadBankMatching();
  if (!accounts.length) return null;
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
  const today = todayISO();
  // Local day of the match: a night sync is still yesterday in UTC.
  const todayAuto = auto.filter((m) => todayISO(new Date(m.matchedAt)) === today);
  return <ToMatchList count={count} proposals={proposals.slice(0, HOME_PROPOSALS)} auto={todayAuto} />;
}
