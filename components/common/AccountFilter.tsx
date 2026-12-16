"use client";

import { useState } from "react";
import { Chip } from "@monetio/ui";
import { type AccountSelection, isAllAccounts, toggleAccount } from "@/lib/domain/account-selection";
import type { NamedRef } from "./options";

export interface AccountFilterProps {
  accounts: NamedRef[];
  /** Controlled selection; empty = all accounts. */
  value?: AccountSelection;
  defaultValue?: AccountSelection;
  onChange?: (next: AccountSelection) => void;
  /** Inside a GET form: one hidden input per selected account, nothing for all. */
  name?: string;
  label?: string;
  className?: string;
}

/** Multi-account filter as a row of chips: "Tutti i conti" plus one chip per account. Hidden with fewer than two accounts. */
export function AccountFilter({ accounts, value, defaultValue = [], onChange, name, label = "Conti", className }: AccountFilterProps) {
  const [inner, setInner] = useState(defaultValue);
  const sel = value ?? inner;
  if (accounts.length < 2) return null;
  const ids = accounts.map((a) => a.id);
  const set = (next: AccountSelection) => {
    if (value === undefined) setInner(next);
    onChange?.(next);
  };
  return (
    <fieldset className={`mio-field min-w-0 ${className ?? ""}`}>
      <legend className="mio-field__label">{label}</legend>
      <div className="flex flex-wrap gap-2">
        <Chip selected={isAllAccounts(sel)} onClick={() => set([])}>
          Tutti i conti
        </Chip>
        {accounts.map((a) => (
          <Chip key={a.id} selected={sel.includes(a.id)} onClick={() => set(toggleAccount(sel, a.id, ids))}>
            {a.name}
          </Chip>
        ))}
      </div>
      {name && sel.map((id) => <input key={id} type="hidden" name={name} value={id} />)}
    </fieldset>
  );
}
