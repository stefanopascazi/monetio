"use client";

import { Check, Trash2 } from "lucide-react";
import { Button, InlineConfirm } from "@monetio/ui";
import { confirmPlanned, deleteTransaction, updateTransaction } from "@/app/actions/transactions";
import type { NamedRef } from "@/components/common/options";
import { useToastAction } from "@/hooks/useToastAction";
import { executionNote, inferredNote, SOURCE_LABEL, type TxnView } from "@/lib/data/views";
import { editDefaults } from "./edit-defaults";
import { TransactionForm } from "./TransactionForm";

/** Expanded body of a transaction: notes, edit form, delete. `onDone` closes the row after a change. */
export function TransactionDetails({ t, accounts, categories, onDone }: { t: TxnView; accounts: NamedRef[]; categories: NamedRef[]; onDone?: () => void }) {
  const { pending, run } = useToastAction();
  // Fee rows follow their bonifico/CBill/transfer: edited and deleted only from it.
  const editable = t.kind !== "adjustment" && !t.isFee;

  return (
    <div className="flex flex-col gap-4 pb-2">
      <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        <div>
          <dt className="inline text-ink-muted">Origine: </dt>
          <dd className="inline">{SOURCE_LABEL[t.source]}</dd>
        </div>
        {t.createdByName && (
          <div>
            <dt className="inline text-ink-muted">Inserito da: </dt>
            <dd className="inline">{t.createdByName}</dd>
          </div>
        )}
        {t.bankBookedOn && (
          <div className="sm:col-span-2">
            <dt className="inline text-ink-muted">Date: </dt>
            <dd className="inline">{executionNote(t.bookedOn, t.bankBookedOn)}</dd>
          </div>
        )}
        {t.inferredFrom != null && (
          <div className="sm:col-span-2">
            <dt className="inline text-ink-muted">Dedotto: </dt>
            <dd className="inline">{inferredNote(t.inferredFrom)}</dd>
          </div>
        )}
        {t.notes && (
          <div className="sm:col-span-2">
            <dt className="text-ink-muted">Note</dt>
            <dd className="whitespace-pre-line">{t.notes}</dd>
          </div>
        )}
      </dl>
      {t.isFee && <p className="text-sm text-ink-muted">Spese collegate a un movimento: si modificano o eliminano dal bonifico, CBill o giroconto a cui appartengono.</p>}
      {t.status === "planned" && !t.isFee && (
        <Button variant="secondary" size="sm" iconStart={<Check />} loading={pending} onClick={() => run(() => confirmPlanned(t.id), onDone)} className="w-fit">
          Registra come avvenuto
        </Button>
      )}
      {editable && (
        <TransactionForm
          embedded
          lockKind={t.isTransfer}
          title="Modifica"
          submitLabel="Salva modifiche"
          action={updateTransaction.bind(null, t.id)}
          accounts={accounts}
          categories={categories}
          onSaved={onDone}
          defaults={editDefaults(t)}
        />
      )}
      {!t.isFee && (
      <InlineConfirm
        triggerLabel="Elimina movimento"
        triggerIcon={<Trash2 />}
        message={
          t.isTransfer
            ? t.feeCents
              ? "Elimino il giroconto su entrambi i conti e le sue spese? Potrai recuperarlo dal cestino per 30 giorni."
              : "Elimino il giroconto su entrambi i conti? Potrai recuperarlo dal cestino per 30 giorni."
            : t.paymentMethod
              ? "Elimino il movimento e le sue eventuali spese? Potrai recuperarlo dal cestino per 30 giorni."
              : "Elimino il movimento? Potrai recuperarlo dal cestino per 30 giorni."
        }
        confirmLabel="Elimina"
        onConfirm={() => run(() => deleteTransaction(t.id), onDone)}
      />
      )}
    </div>
  );
}
