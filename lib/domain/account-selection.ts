// Multi-account filter selection shared by every account filter: a list of ids, empty = all accounts.

export type AccountSelection = string[];

/**
 * Normalised selection: known ids only, no duplicates, in `allIds` order. Picking every account
 * means all, so it collapses to the empty list and new accounts stay included.
 */
export function normalizeSelection(ids: readonly string[], allIds: readonly string[]): AccountSelection {
  const picked = allIds.filter((id) => ids.includes(id));
  return picked.length === allIds.length ? [] : picked;
}

/** Selection from a repeated search param (`?conto=a&conto=b`), limited to `allIds` when given. */
export function selectionParam(v: string | string[] | undefined, allIds?: readonly string[]): AccountSelection {
  const raw = [...new Set((Array.isArray(v) ? v : v ? [v] : []).map((s) => s.trim()).filter(Boolean))];
  return allIds ? normalizeSelection(raw, allIds) : raw;
}

export const isAllAccounts = (sel: AccountSelection) => sel.length === 0;

export const inSelection = (sel: AccountSelection, id: string) => sel.length === 0 || sel.includes(id);

/** Items whose account is selected. */
export const filterByAccount = <T extends { accountId: string }>(items: T[], sel: AccountSelection): T[] =>
  sel.length === 0 ? items : items.filter((i) => sel.includes(i.accountId));

/**
 * Chip toggle: from "all", a click keeps only that account; otherwise it adds or removes it.
 * Removing the last one, or adding the last missing one, goes back to all.
 */
export function toggleAccount(sel: AccountSelection, id: string, allIds: readonly string[]): AccountSelection {
  const next = sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id];
  return normalizeSelection(next, allIds);
}
