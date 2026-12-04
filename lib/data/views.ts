// Serializable view models passed from Server to Client Components.
import { dateLabel } from "../domain/dates";
import type { Account, Category, Member, PaymentMethod, Transaction } from "../domain/types";

export interface TxnView {
  id: string;
  description: string;
  notes: string | null;
  amountCents: number;
  kind: Transaction["kind"];
  status: Transaction["status"];
  bookedOn: string;
  accountId: string;
  accountName: string;
  counterpartAccountId: string | null;
  counterpartName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  categoryIcon: string | null;
  colorIndex: 1 | 2 | 3 | 4 | 5 | 6;
  source: Transaction["source"];
  recurring: boolean;
  isTransfer: boolean;
  paymentMethod: PaymentMethod | null;
  /** Fee row of a bonifico/CBill: read-only, managed from its payment. */
  isFee: boolean;
  /** Linked fee of a payment (positive), null when none. */
  feeCents: number | null;
  /** Display name of whoever entered it; null when unknown (imports, automatic bookings). */
  createdByName: string | null;
  /** Kept out of decreasing estimates. */
  skipEstimates: boolean;
  /** Similar movements its description and category were inferred from; null/absent when not inferred. */
  inferredFrom?: number | null;
  /** Bank booking day when it differs from the day the movement was made (#133). */
  bankBookedOn?: string | null;
  balanceAfterCents?: number;
  /** Bank operation (#144): the expectations this bank movement paid, shown inside it. */
  bankItems?: TxnView[];
  /** Bank reference of the operation, to add expectations to it (#146). */
  bankOperationRef?: string | null;
}

/** Why an inferred bank movement reads the way it does (#132). */
export const inferredNote = (count: number) =>
  `La banca non ha inviato dettagli: descrizione e categoria vengono da ${count === 1 ? "1 movimento simile" : `${count} movimenti simili`}. Salva per confermarle.`;

/** Execution and booking day of a bank movement booked later than it was made (#133). */
export const executionNote = (bookedOn: string, bankBookedOn: string) => `eseguito il ${dateLabel(bookedOn)}, contabilizzato dalla banca il ${dateLabel(bankBookedOn)}.`;

export const HIDDEN_ACCOUNT = "Conto privato";
export const FORMER_MEMBER = "Ex membro";

/** Label of an account the viewer cannot see, naming its owner when known. */
export const hiddenAccountName = (ownerName: string | null | undefined) => (ownerName?.trim() ? `${HIDDEN_ACCOUNT} di ${ownerName.trim()}` : HIDDEN_ACCOUNT);

/** Name of the member who created a transaction; FORMER_MEMBER when the user left the household. */
export function creatorName(createdBy: string | null, members: Pick<Member, "userId" | "displayName">[]): string | null {
  if (!createdBy) return null;
  return members.find((m) => m.userId === createdBy)?.displayName ?? FORMER_MEMBER;
}

export function toTxnView(
  t: Transaction & { balanceAfterCents?: number; bankItems?: Transaction[] },
  accounts: Pick<Account, "id" | "name">[],
  categories: Category[],
  members: Pick<Member, "userId" | "displayName">[] = [],
): TxnView {
  const acc = new Map(accounts.map((a) => [a.id, a.name]));
  const cat = categories.find((c) => c.id === t.categoryId);
  return {
    id: t.id,
    description: t.description,
    notes: t.notes,
    amountCents: t.amountCents,
    kind: t.kind,
    status: t.status,
    bookedOn: t.bookedOn,
    accountId: t.accountId,
    accountName: acc.get(t.accountId) ?? HIDDEN_ACCOUNT,
    counterpartAccountId: t.counterpartAccountId,
    counterpartName: t.counterpartAccountId ? (acc.get(t.counterpartAccountId) ?? HIDDEN_ACCOUNT) : null,
    categoryId: t.categoryId,
    categoryName: cat?.name ?? null,
    categoryIcon: cat?.icon ?? (t.bankItems ? "landmark" : t.kind === "transfer" ? "arrow-left-right" : t.paymentMethod ? "landmark" : t.parentTransactionId ? "percent" : null),
    colorIndex: cat?.colorIndex ?? 3,
    source: t.source,
    recurring: !!(t.recurringRuleId || t.contributionRuleId),
    isTransfer: !!t.transferGroupId || t.kind === "transfer",
    paymentMethod: t.paymentMethod,
    isFee: !!t.parentTransactionId,
    feeCents: t.feeCents,
    createdByName: creatorName(t.createdBy, members),
    skipEstimates: t.skipEstimates,
    inferredFrom: t.inferredFrom,
    bankBookedOn: t.bankBookedOn && t.bankBookedOn !== t.bookedOn ? t.bankBookedOn : null,
    balanceAfterCents: t.balanceAfterCents,
    ...(t.bankItems ? { bankItems: t.bankItems.map((i) => toTxnView(i, accounts, categories, members)), bankOperationRef: t.bankBatchRef ?? t.bankRef ?? null } : {}),
  };
}

export const SOURCE_LABEL: Record<Transaction["source"], string> = {
  manual: "Inserito a mano",
  import: "Importato dal foglio",
  rule: "Da ricorrenza",
  contribution: "Da quota automatica",
  bank: "Dalla banca",
};
