// The bank operation is what counts in a statement (#144): rows matched to a bank movement are shown
// as that movement (its text, its amount), with the expectations it paid inside.
import type { Transaction } from "./types";

/** Prefix of the synthetic row id standing for a bank operation. */
export const BANK_OPERATION_PREFIX = "bank:";

/** Text shown when the bank's own text was not kept (matched before it was stored). */
export const FALLBACK_BANK_TEXT = "Operazione bancaria";

export type WithBankItems<T> = T & { bankItems?: T[] };

/** Rule or contribution row reconciled with a bank movement: an expectation the bank confirmed. */
const isMatchedExpectation = (t: Transaction) => !!(t.recurringRuleId || t.contributionRuleId) && !!(t.bankRef || t.bankBatchRef);

/**
 * Rows of a cumulative payment (same account and bank batch reference) become one row with the bank
 * total; a single matched expectation becomes a row with the bank's text. Both carry `bankItems`.
 * Other rows pass through. Order follows the first row of each operation.
 */
export function groupBankOperations<T extends Transaction>(rows: T[]): WithBankItems<T>[] {
  const batches = new Map<string, T[]>();
  for (const t of rows) {
    if (!t.bankBatchRef) continue;
    const key = `${t.accountId}\u0000${t.bankBatchRef}`;
    batches.set(key, [...(batches.get(key) ?? []), t]);
  }
  const out: WithBankItems<T>[] = [];
  const emitted = new Set<string>();
  for (const t of rows) {
    if (t.bankBatchRef) {
      const key = `${t.accountId}\u0000${t.bankBatchRef}`;
      if (emitted.has(key)) continue;
      emitted.add(key);
      const items = batches.get(key)!;
      const counterparts = new Set(items.map((i) => i.counterpartAccountId));
      const allTransfers = items.every((i) => i.kind === "transfer");
      const total = items.reduce((s, i) => s + i.amountCents, 0);
      out.push({
        ...t,
        id: `${BANK_OPERATION_PREFIX}${t.id}`,
        description: items.find((i) => i.bankDescription)?.bankDescription ?? FALLBACK_BANK_TEXT,
        amountCents: total,
        kind: allTransfers ? "transfer" : total >= 0 ? "income" : "expense",
        counterpartAccountId: counterparts.size === 1 ? t.counterpartAccountId : null,
        transferGroupId: null,
        categoryId: null,
        recurringRuleId: null,
        contributionRuleId: null,
        paymentMethod: null,
        feeCents: null,
        notes: null,
        bankItems: items,
      });
    } else if (isMatchedExpectation(t)) {
      out.push({ ...t, id: `${BANK_OPERATION_PREFIX}${t.id}`, description: t.bankDescription ?? t.description, bankItems: [t] });
    } else {
      out.push(t);
    }
  }
  return out;
}
