import { PageHeader } from "@monetio/ui";
import { loadBankMatching, loadBankOperation } from "@/lib/data/bank-matching";
import { stringParam } from "@/lib/data/params";
import { AutoMatchList } from "./AutoMatchList";
import { ExtendMatch } from "./ExtendMatch";
import { ManualMatch } from "./ManualMatch";
import { ProposalList } from "./ProposalList";

type SP = Record<string, string | string[] | undefined>;

/** "Da abbinare" (#146): proposals, automatic matches with undo, manual matching. */
export async function MatchingView({ searchParams }: { searchParams: Promise<SP> }) {
  const [sp, { accounts, auto }] = await Promise.all([searchParams, loadBankMatching()]);
  const accountId = stringParam(sp.conto);
  const ref = stringParam(sp.operazione);
  const extending = accountId && ref ? await loadBankOperation(accountId, ref) : null;
  const extendable = extending ? (accounts.find((a) => a.accountId === extending.accountId)?.expectations ?? []) : [];
  return (
    <>
      <PageHeader title="Da abbinare" description="Fa fede la banca: abbina i suoi movimenti a quello che aspettavi." />
      {!accounts.length ? (
        <p className="text-sm text-ink-muted">Collega un conto alla banca per abbinare i suoi movimenti.</p>
      ) : (
        <section className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="flex flex-col gap-4">
            <ProposalList accounts={accounts} />
            <AutoMatchList matches={auto} />
          </div>
          <div className="flex flex-col gap-4">
            {extending && <ExtendMatch key={`${extending.accountId}:${extending.ref}`} operation={extending} expectations={extendable} backHref={`/da-abbinare?conto=${extending.accountId}`} />}
            <ManualMatch accounts={accounts} initialAccountId={accountId} />
          </div>
        </section>
      )}
    </>
  );
}
