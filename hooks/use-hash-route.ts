import { useEffect, useState } from 'react';

export type PageRoute = 'inbox' | 'library' | 'stats' | 'conflicts' | 'settings';

export interface RouteState {
  page: PageRoute;
  recordId?: string;
}

export function parseHashRoute(hash: string): RouteState {
  const raw = (hash || '').replace(/^#\/?/, '');
  const [name, query = ''] = raw.split('?');
  const page: PageRoute =
    name === 'library' ||
    name === 'stats' ||
    name === 'conflicts' ||
    name === 'settings'
      ? name
      : 'inbox';
  const params = new URLSearchParams(query);
  const recordRaw = params.get('record');
  const recordId =
    recordRaw && /^[A-Za-z0-9_-]{1,64}$/.test(recordRaw) ? recordRaw : undefined;
  return { page, ...(recordId ? { recordId } : {}) };
}

export function buildHash(page: PageRoute, params?: { recordId?: string }): string {
  if (params?.recordId && /^[A-Za-z0-9_-]{1,64}$/.test(params.recordId)) {
    return '#' + page + '?record=' + encodeURIComponent(params.recordId);
  }
  return '#' + page;
}

export function useHashRoute(): {
  route: RouteState;
  navigate: (page: PageRoute, params?: { recordId?: string }) => void;
} {
  const [route, setRoute] = useState<RouteState>(() =>
    parseHashRoute(window.location.hash),
  );

  useEffect(() => {
    const onHash = () => setRoute(parseHashRoute(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const navigate = (page: PageRoute, params?: { recordId?: string }): void => {
    const target = buildHash(page, params);
    if (window.location.hash === target) {
      setRoute(parseHashRoute(target));
      return;
    }
    window.location.hash = target;
  };

  return { route, navigate };
}
