export interface HttpRequestInit extends RequestInit {
  cache?: 'no-store' | 'no-cache';
}

export function fetchWithInit(
  fetchImpl: typeof fetch,
  url: string,
  init?: HttpRequestInit,
): Promise<Response> {
  return fetchImpl(url, init);
}
