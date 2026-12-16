import { StreamBlock } from "@/components/common/StreamBlock";
import { loadStatisticsAccounts } from "./data";
import { selectionParam } from "@/lib/domain/account-selection";
import { periodParam } from "./params";
import { StatisticsContent } from "./StatisticsContent";
import { StatisticsFilters } from "./StatisticsFilters";

/** Where the money went: booked data only, filtered by account and period. */
export async function StatisticsView({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [params, accounts] = await Promise.all([searchParams, loadStatisticsAccounts()]);
  const period = periodParam(params.mesi);
  // Visible accounts only: an unknown id would otherwise empty every figure.
  const accountIds = selectionParam(
    params.conto,
    accounts.map((a) => a.id),
  );
  return (
    <>
      <StatisticsFilters accounts={accounts} accountIds={accountIds} period={period} />
      <StreamBlock height={480}>
        <StatisticsContent accountIds={accountIds} months={Number(period)} />
      </StreamBlock>
    </>
  );
}
