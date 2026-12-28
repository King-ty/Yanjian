import AgentTokensPanel from './agent-tokens-panel.tsx';
import { GitHubSection } from './settings/github-section.tsx';
import { ZoteroSection } from './settings/zotero-section.tsx';
import { ObsidianSection } from './settings/obsidian-section.tsx';
import { SyncSection } from './settings/sync-section.tsx';
import { NotificationsSection } from './settings/notifications-section.tsx';
import { AppearanceSection } from './settings/appearance-section.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';

export default function SettingsWorkspace() {
  const { tr } = useI18n();
  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-serif text-2xl font-bold tracking-wide">
          {tr('设置与连接')}
        </h1>
        <p className="mt-1 text-sm text-yj-muted">
          {tr(
            '两种登录方式任选：一键 GitHub 授权，或自行粘贴 Token。令牌只存在你的设备上。',
          )}
        </p>
      </div>
      <AppearanceSection />
      <GitHubSection />
      <AgentTokensPanel />
      <ZoteroSection />
      <ObsidianSection />
      <NotificationsSection />
      <SyncSection />
    </div>
  );
}
