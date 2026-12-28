import { FlaskConical, LogOut } from 'lucide-react';
import { Button } from './ui/button.tsx';
import { SectionCard } from './ui/section-card.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';
import { useDemoMode } from './demo-context.tsx';

export function DemoBanner() {
  const { tr } = useI18n();
  const demo = useDemoMode();
  if (!demo.active) return null;
  return (
    <div
      className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-yj-line bg-yj-soft px-3.5 py-3"
      data-testid="demo-banner"
      role="status"
    >
      <p className="text-sm text-yj-ink">
        {tr('当前正在体验本机演示数据（仅内存、不联网、不写仓库）。')}
      </p>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => demo.exit()}
        data-testid="demo-exit"
      >
        <LogOut className="h-4 w-4" /> {tr('退出演示')}
      </Button>
    </div>
  );
}

export function DemoSection() {
  const { tr } = useI18n();
  const demo = useDemoMode();
  return (
    <SectionCard title={tr('本机演示体验')} testId="demo-section">
      <p className="text-sm leading-6 text-yj-muted">
        {tr(
          '无需账号与网络，即可在本机体验收件箱筛选、忽略理由、收录与统计。演示数据仅保存在本次会话内存中，退出演示即清除，绝不写入或同步到任何仓库。',
        )}
      </p>
      {demo.active ? (
        <Button
          variant="secondary"
          onClick={() => demo.exit()}
          data-testid="demo-exit-settings"
        >
          <LogOut className="h-4 w-4" /> {tr('退出演示')}
        </Button>
      ) : (
        <Button
          variant="primary"
          onClick={() => void demo.enter()}
          data-testid="demo-load-settings"
        >
          <FlaskConical className="h-4 w-4" /> {tr('载入本机演示数据')}
        </Button>
      )}
    </SectionCard>
  );
}
