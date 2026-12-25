import { useState } from 'react';

// Windowed list pagination for large local feeds; resets window when filterKey changes
// without calling setState inside an effect.
export function usePagedList<T>(
  items: readonly T[],
  filterKey: string,
  pageSize = 50,
): {
  shown: T[];
  total: number;
  shownCount: number;
  hasMore: boolean;
  loadMore: () => void;
} {
  const [state, setState] = useState({ key: filterKey, n: pageSize });
  const limit = state.key === filterKey ? state.n : pageSize;
  const total = items.length;
  const shownCount = Math.min(limit, total);
  return {
    shown: items.slice(0, limit),
    total,
    shownCount,
    hasMore: total > limit,
    loadMore: () => setState({ key: filterKey, n: limit + pageSize }),
  };
}
