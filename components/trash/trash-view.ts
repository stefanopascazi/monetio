// Turns trash items into the rows TrashList shows: names of accounts and members, dates, time left.
import { dateLabel, todayISO } from "@/lib/domain/dates";
import { daysLeft, daysLeftLabel, type TrashItem } from "@/lib/domain/trash";
import type { TrashRow } from "./TrashList";

export function toTrashRows(
  items: TrashItem[],
  accountNames: Record<string, string>,
  memberNames: Record<string, string>,
  now: Date,
): TrashRow[] {
  return items.map((i) => {
    const who = i.deletedBy ? memberNames[i.deletedBy] : undefined;
    const on = dateLabel(todayISO(new Date(i.deletedAt)));
    return {
      id: i.id,
      kind: i.kind,
      label: i.label,
      amountCents: i.amountCents,
      detail: [accountNames[i.accountId] ?? "Conto", i.itemDate ? dateLabel(i.itemDate) : null].filter(Boolean).join(" · "),
      deleted: who ? `Eliminato da ${who} il ${on}` : `Eliminato il ${on}`,
      left: daysLeftLabel(daysLeft(i.deletedAt, now)),
    };
  });
}
