import { useAppearance } from '@/hooks/use-i18n.ts';
import { SectionCard } from '../ui/section-card.tsx';
import { Field } from '../ui/input.tsx';
import { Select } from '../ui/select.tsx';
import type { LanguagePreference } from '@/lib/i18n/locale.ts';
import type { ThemePreference } from '@/lib/app/appearance-coordinator.ts';

export function AppearanceSection() {
  const view = useAppearance();
  return (
    <SectionCard title={view.tr('外观与语言')} testId="appearance-section">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={view.tr('外观')}>
          <Select
            value={view.theme}
            aria-label={view.tr('外观')}
            onChange={(e) => view.setThemePreference(e.target.value as ThemePreference)}
          >
            <option value="auto">{view.tr('跟随系统')}</option>
            <option value="light">{view.tr('浅色')}</option>
            <option value="dark">{view.tr('深色')}</option>
          </Select>
        </Field>
        <Field label={view.tr('语言')}>
          <Select
            value={view.language}
            aria-label={view.tr('语言')}
            onChange={(e) =>
              view.setLanguagePreference(e.target.value as LanguagePreference)
            }
          >
            <option value="auto">{view.tr('跟随系统')}</option>
            <option value="zh-CN">{view.tr('中文')}</option>
            <option value="en">English</option>
          </Select>
        </Field>
      </div>
      <p className="text-xs text-yj-muted">
        {view.tr('偏好仅保存在本机设备，不随 Git 数据仓库同步。')}
      </p>
      {view.storageError && (
        <p className="text-xs text-yj-warn" role="status">
          {view.tr('已切换，但当前环境无法保存偏好，重启后可能恢复默认。')}
        </p>
      )}
    </SectionCard>
  );
}
