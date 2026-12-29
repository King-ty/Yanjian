import { useI18n } from '@/hooks/use-i18n.ts';
import { Button } from '../ui/button.tsx';
import { Field } from '../ui/input.tsx';

function suggestNextTime(existing: string[]): string {
  const set = new Set(existing);
  const last = existing[existing.length - 1] || '09:00';
  const [lh, lm] = last.split(':').map(Number);
  for (let step = 1; step <= 24; step++) {
    const h = (lh + step) % 24;
    const candidate = `${String(h).padStart(2, '0')}:${String(lm || 0).padStart(2, '0')}`;
    if (!set.has(candidate)) return candidate;
  }
  return '12:00';
}

export function TimePoints({
  times,
  change,
  busy = false,
}: {
  times: string[];
  change: (next: string[]) => void;
  busy?: boolean;
}) {
  const { tr } = useI18n();
  return (
    <Field label={tr('每天拉取时间点（本机时间）')}>
      <div className="space-y-2" data-testid="watch-times-list">
        {times.map((t, idx) => (
          <div key={idx} className="flex items-center gap-2">
            <input
              type="time"
              aria-label={tr('推送时间点{{n}}', { n: idx + 1 })}
              className="min-h-11 rounded-lg border border-yj-line bg-yj-surface px-3 text-sm text-yj-ink"
              disabled={busy}
              value={t}
              onChange={(e) => {
                if (!e.target.value) return;
                const next = times.map((v, j) => (j === idx ? e.target.value : v));
                change(next);
              }}
            />
            {times.length > 1 && (
              <Button
                size="sm"
                variant="secondary"
                aria-label={tr('删除时间点{{n}}', { n: idx + 1 })}
                disabled={busy}
                onClick={() => change(times.filter((_, j) => j !== idx))}
              >
                {tr('删除')}
              </Button>
            )}
          </div>
        ))}
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || times.length >= 5}
          onClick={() => change([...times, suggestNextTime(times)])}
        >
          {tr('添加时间点')}
        </Button>
      </div>
    </Field>
  );
}
