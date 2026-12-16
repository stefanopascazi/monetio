"use client";

import { AccountFilter } from "@/components/common/AccountFilter";
import type { NamedRef } from "@/components/common/options";
import { useProjectionAccount } from "./ProjectionAccountContext";

/** Page-wide account picker driving every projection section. */
export function ProjectionAccountPicker({ accounts }: { accounts: NamedRef[] }) {
  const { selected, setSelected } = useProjectionAccount();
  return <AccountFilter accounts={accounts} value={selected} onChange={setSelected} />;
}
