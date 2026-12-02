"use client";

import { useCallback, useState } from "react";

/**
 * Hovered item index of a chart, bound to the data it was set on.
 * Returns null once `data` changes or the index falls past `length`, so a stale
 * hover (e.g. a tap on touch devices never fires mouseleave) can't read a missing item.
 */
export function useHoverIndex(data: unknown, length: number) {
  const [state, setState] = useState<{ data: unknown; index: number | null }>({ data, index: null });
  const index = state.data === data && state.index != null && state.index >= 0 && state.index < length ? state.index : null;
  const setHover = useCallback((next: number | null) => setState({ data, index: next }), [data]);
  return [index, setHover] as const;
}
