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
      className="mb-3 flex flex-wrap items-center justify-between gap-x-1 rounded-xl border border-yj-info-line bg-yj-pale px-2.5 py-1.5"
      data-testid="demo-banner"
      role="status"
    >
      <span className="mr-auto hidden text-sm sm:inline font-medium text-yj-ink">
        {tr('虚构资料 · 仅本机')}
      </span>
      <a
        className="inline-flex min-h-11 items-center text-xs sm:text-sm font-medium text-yj-link underline"
        href="#library?record=demo-review"
        data-testid="demo-question"
      >
        {tr('示例问题')}
      </a>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => void demo.reset()}
        data-testid="demo-reset"
        aria-label={tr('重置示例')}
      >
        {tr('重置')}
      </Button>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => demo.exit()}
        data-testid="demo-exit"
      >
        <LogOut className="hidden h-4 w-4 sm:block" /> {tr('退出演示')}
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
