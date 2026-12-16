"use client";

import { RotateCcw, Trash2 } from "lucide-react";
import { Amount, Badge, Button, Card, EmptyState, InlineConfirm } from "@monetio/ui";
import { purgeTrashItem, restoreTrashItem } from "@/app/actions/trash";
import { useToastAction } from "@/hooks/useToastAction";
import { TRASH_KIND_LABEL, TRASH_RETENTION_DAYS } from "@/lib/domain/trash";

export interface TrashRow {
  id: string;
  kind: keyof typeof TRASH_KIND_LABEL;
  label: string;
  amountCents: number | null;
  /** e.g. "Conto cointestato · 10 dic 2026". */
  detail: string;
  /** e.g. "Eliminato da Asha il 16 dic 2026". */
  deleted: string;
  /** e.g. "Ancora 12 giorni". */
  left: string;
}

/** Deleted items still recoverable: restore puts them back as they were, purge empties them for good. */
export function TrashList({ items }: { items: TrashRow[] }) {
  const { run, pending } = useToastAction();
  return (
    <Card title="Cestino" subtitle={`Movimenti, ricorrenze e quote eliminati negli ultimi ${TRASH_RETENTION_DAYS} giorni`} padding="none">
      {!items.length ? (
        <EmptyState icon={<Trash2 />} title="Il cestino è vuoto" description={`Quello che elimini resta qui per ${TRASH_RETENTION_DAYS} giorni, poi sparisce.`} />
      ) : (
        <ul className="divide-y divide-border">
          {items.map((i) => (
            <li key={i.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex items-center gap-2">
                  <Badge size="sm">{TRASH_KIND_LABEL[i.kind]}</Badge>
                  <span className="truncate font-semibold">{i.label}</span>
                </div>
                <span className="text-sm text-ink-muted">{i.detail}</span>
                <span className="text-xs text-ink-muted">
                  {i.deleted} · {i.left}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                {i.amountCents !== null && <Amount cents={i.amountCents} tone={i.amountCents < 0 ? "expense" : "income"} size="sm" />}
                <Button variant="ghost" size="sm" iconStart={<RotateCcw />} disabled={pending} onClick={() => run(() => restoreTrashItem(i.id))}>
                  Ripristina
                </Button>
                <InlineConfirm
                  triggerLabel="Elimina definitivamente"
                  message="Lo elimino per sempre? Non si potrà più recuperare."
                  confirmLabel="Elimina"
                  onConfirm={() => run(() => purgeTrashItem(i.id))}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
