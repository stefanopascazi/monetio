import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AccountSettings } from "@/components/accounts/AccountSettings";
import { RememberAccount } from "@/components/accounts/RememberAccount";
import { SwipeArea } from "@/components/accounts/SwipeArea";
import { StreamBlock } from "@/components/common/StreamBlock";
import { TopBarAction } from "@/components/shell/TopBarAction";
import { bankAccountsFor } from "@/lib/banking/connections";
import { listMyBankConnections } from "@/lib/data/bank-connections";
import { loadBankMatching } from "@/lib/data/bank-matching";
import { getContext } from "@/lib/data/context";
import { listAccounts } from "@/lib/data/queries";
import { recapMonth } from "@/lib/data/recap-month";
import { statementPeriod } from "@/lib/data/statement-period";
import { todayISO } from "@/lib/domain/dates";
import { accountHref, adjacentAccounts, switcherAccounts } from "@/lib/navigation/account-nav";
import { AccountPanes } from "./AccountPanes";
import { AccountBankCard } from "./sections/AccountBankCard";
import { AccountToMatch } from "./sections/AccountToMatch";
import { BalanceHistoryCard } from "./sections/BalanceHistoryCard";
import { MonthRecapCard } from "./sections/MonthRecapCard";
import { StatementCard } from "./sections/StatementCard";
import { UncategorisedCard } from "./sections/UncategorisedCard";

/**
 * Account page body: name, balance and colour live in the carousel card above (conti layout),
 * the settings gear sits in the top bar. Statement, recap (planned rows included) and chart stream on their own.
 * New movements come from the top bar "+".
 */
export async function StatementView({ id, searchParams }: { id: string; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [ctx, accounts, sp, connections, matching] = await Promise.all([getContext(), listAccounts(), searchParams, listMyBankConnections(), loadBankMatching()]);
  const account = accounts.find((a) => a.id === id);
  if (!account) notFound();

  const today = todayISO();
  // "Banca" tab: the viewer's own bank feeds this account, or another member's bank left movements to match.
  const toMatch = matching.accounts.find((a) => a.accountId === id)?.proposals.length ?? 0;
  const hasBank = toMatch > 0 || bankAccountsFor(connections, id).length > 0;
  const period = statementPeriod(sp, today, account.openingDate);
  // Chart year follows the selected period; the latest rows show the current year.
  const year = Number((period.kind === "recent" ? today : period.to).slice(0, 4));
  // Swipe targets follow the carousel order and keep the selected period.
  const { prev, next } = adjacentAccounts(switcherAccounts(accounts, id), id);
  const prevHref = prev && accountHref(prev.id, sp);
  const nextHref = next && accountHref(next.id, sp);

  return (
    <>
      <RememberAccount id={id} />
      <h1 className="sr-only">{account.name}</h1>
      <TopBarAction>
        <AccountSettings account={account} canMakePrivate={!account.ownerMemberId || account.ownerMemberId === ctx.me.id} />
      </TopBarAction>
      <SwipeArea prevHref={prevHref} nextHref={nextHref}>
        <AccountPanes
          side={
            <>
              <StreamBlock height={160}>
                <MonthRecapCard accountId={id} balanceCents={account.balanceCents} today={today} month={recapMonth(sp.proiezione, today)} sp={sp} />
              </StreamBlock>
              <Suspense fallback={null}>
                <BalanceHistoryCard accountId={id} accountName={account.name} year={year} />
              </Suspense>
            </>
          }
          statement={
            <StreamBlock height={480}>
              <StatementCard accountId={id} openingDate={account.openingDate} period={period} today={today} />
            </StreamBlock>
          }
          bank={
            hasBank ? (
              <StreamBlock height={240}>
                <div className="flex flex-col gap-4">
                  <AccountToMatch accountId={id} />
                  <AccountBankCard accountId={id} balanceCents={account.balanceCents} today={today} />
                </div>
              </StreamBlock>
            ) : undefined
          }
          bankCount={toMatch}
          openBank={sp.sezione === "banca"}
          uncategorised={
            <StreamBlock height={240}>
              <UncategorisedCard accountId={id} />
            </StreamBlock>
          }
        />
      </SwipeArea>
    </>
  );
}
