import { fetchWithInit } from '../utils/http.ts';
import type { Platform, LocalStore } from '../platform/types.ts';

export function createPlatformActions(platform: Platform, getStore: () => LocalStore) {
  return {
    async fetchGitHubRepoMeta(
      repo: string,
      token?: string,
    ): Promise<{ id?: number; private?: boolean }> {
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('仓库格式应为 owner/repo');
      const res = await fetchWithInit(
        platform.fetch,
        'https://api.github.com/repos/' + repo,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            ...(token ? { Authorization: 'Bearer ' + token } : {}),
          },
          cache: 'no-store',
          redirect: 'error',
        },
      );
      if (!res.ok) throw new Error('读取仓库信息失败 (HTTP ' + res.status + ')');
      return (await res.json()) as { id?: number; private?: boolean };
    },

    openObsidianLink(recordId: string) {
      const link =
        getStore().getSnapshot().state.integrations.links?.[recordId]?.obsidian;
      if (link) {
        platform.openExternal(
          'obsidian://open?vault=' +
            encodeURIComponent(link.vault) +
            '&file=' +
            encodeURIComponent(link.path.replace(/\.md$/, '')),
        );
      }
    },

    openExternalUrl(url: string) {
      if (
        !url.startsWith('https://') &&
        !url.startsWith('obsidian://') &&
        !url.startsWith('zotero://')
      )
        return;
      platform.openExternal(url);
    },
  };
}
