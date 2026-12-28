import * as React from 'react';
import { cn } from '@/lib/utils.ts';

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      'min-h-11 w-full rounded-[10px] border border-yj-input bg-yj-surface px-3.5 py-2 text-yj-ink placeholder:text-yj-placeholder focus:outline-3 focus:outline-yj-focus',
      className,
    )}
    {...props}
  />
));
Input.displayName = 'Input';

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      'w-full rounded-[10px] border border-yj-input bg-yj-surface px-3.5 py-2.5 text-yj-ink placeholder:text-yj-placeholder focus:outline-3 focus:outline-yj-focus',
      className,
    )}
    {...props}
  />
));
Textarea.displayName = 'Textarea';

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-sm font-medium text-yj-ink">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-yj-muted">{hint}</span>}
    </label>
  );
}
