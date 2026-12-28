import { GitHubSection } from './settings/github-section.tsx';
import { ZoteroSection } from './settings/zotero-section.tsx';
import { ObsidianSection } from './settings/obsidian-section.tsx';
import { SyncSection } from './settings/sync-section.tsx';
import { NotificationsSection } from './settings/notifications-section.tsx';
import { AppearanceSection } from './settings/appearance-section.tsx';
import { useDemoMode } from './demo-context.tsx';
import { DemoSection } from './demo-controls.tsx';
import { useControllerState } from '@/hooks/controller-context.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';

export default function SettingsWorkspace() {
  const { tr } = useI18n();
  const { workspaceKey } = useControllerState();
  const demo = useDemoMode();
  if (demo.active)
    return (
      <div className="space-y-5">
        <h1 className="font-serif text-2xl font-bold">{tr('设置')}</h1>
        <DemoSection />
        <p className="text-sm text-yj-muted">
          {tr('语言和主题与日常使用共用。重置或退出会清除本次示例改动。')}
        </p>
        <AppearanceSection />
      </div>
    );
  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-serif text-2xl font-bold tracking-wide">
          {tr('设置与连接')}
        </h1>
        <p className="mt-1 text-sm text-yj-muted">
          {tr('用仅限所选私库的个人令牌直连 GitHub，或在本机离线使用。')}
        </p>
      </div>
      <DemoSection />
      <AppearanceSection />
      <GitHubSection />
      <ZoteroSection key={'ZoteroSection' + workspaceKey} />
      <ObsidianSection key={'ObsidianSection' + workspaceKey} />
      <NotificationsSection key={'NotificationsSection' + workspaceKey} />
      <SyncSection key={'SyncSection' + workspaceKey} />
    </div>
  );
}
