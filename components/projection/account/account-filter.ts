import type { ProjectionPoint } from "@monetio/ui";
import type { NamedRef } from "@/components/common/options";
import { type AccountSelection, inSelection } from "@/lib/domain/account-selection";
import type { ProjectionSeries } from "../ProjectionPanel";

/** Id of the server series summing every account. */
export const ALL_SERIES = "all";

/** Accounts shown for the page-wide selection; a selection matching none falls back to all. */
export function visibleAccounts<T extends NamedRef>(accounts: T[], selected: AccountSelection): T[] {
  const some = accounts.filter((a) => inSelection(selected, a.id));
  return some.length ? some : accounts;
}

/**
 * Series for the selection: the server one for all or a single account, otherwise the point-wise
 * sum of the selected accounts. Bands add up too, as their margins do on the server.
 */
export function selectedSeries(series: ProjectionSeries[], selected: AccountSelection): ProjectionSeries | undefined {
  const all = series.find((s) => s.id === ALL_SERIES) ?? series[0];
  const picked = series.filter((s) => s.id !== ALL_SERIES && selected.includes(s.id));
  if (!picked.length) return all;
  if (picked.length === 1) return picked[0];
  return {
    id: picked.map((s) => s.id).join("+"),
    name: picked.map((s) => s.name).join(" + "),
    points: picked[0].points.map((p, i) => sumPoints(picked.map((s) => s.points[i]))),
  };
}

function sumPoints(points: ProjectionPoint[]): ProjectionPoint {
  const sum = (f: (p: ProjectionPoint) => number) => points.reduce((s, p) => s + f(p), 0);
  const value = sum((p) => p.valueCents);
  const low = sum((p) => p.lowCents ?? p.valueCents);
  const high = sum((p) => p.highCents ?? p.valueCents);
  const { label, projected } = points[0];
  return { label, valueCents: value, ...(projected ? { projected } : {}), ...(high > low ? { lowCents: low, highCents: high } : {}) };
}
