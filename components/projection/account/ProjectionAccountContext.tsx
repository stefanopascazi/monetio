"use client";

import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import type { AccountSelection } from "@/lib/domain/account-selection";

interface ProjectionAccountState {
  /** Selected accounts; empty = all. */
  selected: AccountSelection;
  setSelected: (ids: AccountSelection) => void;
}

const ProjectionAccountContext = createContext<ProjectionAccountState>({ selected: [], setSelected: () => {} });

// Client-only selection: switching accounts re-filters already streamed data, no server round trip.
export function ProjectionAccountProvider({ children }: { children: ReactNode }) {
  const [selected, setSelected] = useState<AccountSelection>([]);
  const value = useMemo(() => ({ selected, setSelected }), [selected]);
  return <ProjectionAccountContext.Provider value={value}>{children}</ProjectionAccountContext.Provider>;
}

export const useProjectionAccount = () => useContext(ProjectionAccountContext);
