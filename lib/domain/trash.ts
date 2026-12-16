// Trash (#106): deleted movements, recurring rules and contributions, recoverable for 30 days.

export const TRASH_RETENTION_DAYS = 30;

export type TrashKind = "transaction" | "rule" | "contribution";

export interface TrashItem {
  id: string;
  kind: TrashKind;
  label: string;
  amountCents: number | null;
  /** Booking date of a movement; null for rules and contributions. */
  itemDate: string | null;
  accountId: string;
  deletedBy: string | null;
  deletedAt: string;
}

export const TRASH_KIND_LABEL: Record<TrashKind, string> = {
  transaction: "Movimento",
  rule: "Ricorrenza",
  contribution: "Quota",
};

const DAY_MS = 86_400_000;

/** Whole days before the item is emptied for good: 0 on the last day. */
export function daysLeft(deletedAt: string, now: Date): number {
  const end = new Date(deletedAt).getTime() + TRASH_RETENTION_DAYS * DAY_MS;
  return Math.max(0, Math.floor((end - now.getTime()) / DAY_MS));
}

/** Italian copy for the time left: "Ultimo giorno", "Ancora 1 giorno", "Ancora 12 giorni". */
export function daysLeftLabel(days: number): string {
  if (days <= 0) return "Ultimo giorno";
  return days === 1 ? "Ancora 1 giorno" : `Ancora ${days} giorni`;
}
