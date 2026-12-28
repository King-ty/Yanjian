import type { ReactNode } from 'react';

export function SectionCard({
  title,
  badge,
  children,
  testId,
}: {
  title: string;
  badge?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <section
      className="space-y-3 rounded-2xl border border-yj-line bg-yj-surface p-4 sm:p-5"
      {...(testId ? { 'data-testid': testId } : {})}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-yj-ink">{title}</h2>
        {badge}
      </div>
      {children}
    </section>
  );
}
