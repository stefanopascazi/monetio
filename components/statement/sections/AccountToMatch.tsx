import Link from "@/components/common/AppLink";
import { Badge, Card } from "@monetio/ui";
import { loadBankMatching } from "@/lib/data/bank-matching";

/** This account's bank movements waiting for a match, with a link to "Da abbinare" (#146). */
export async function AccountToMatch({ accountId }: { accountId: string }) {
  const { accounts } = await loadBankMatching();
  const count = accounts.find((a) => a.accountId === accountId)?.proposals.length ?? 0;
  if (!count) return null;
  return (
    <Card
      title="Da abbinare"
      subtitle={count === 1 ? "1 movimento della banca potrebbe pagare qualcosa che aspettavi" : `${count} movimenti della banca potrebbero pagare qualcosa che aspettavi`}
      action={<Badge tone="warning">{count}</Badge>}
    >
      <Link href={`/da-abbinare?conto=${accountId}`} className="text-sm font-semibold text-brand-ink">
        Abbina ora
      </Link>
    </Card>
  );
}
