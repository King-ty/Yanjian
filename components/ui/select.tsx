import * as React from 'react';
import { cn } from '@/lib/utils.ts';

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, children, ...props }, ref) => (
  <select
    ref={ref}
    className={cn(
      'min-h-11 w-full rounded-[10px] border border-yj-input bg-yj-surface px-2.5 text-yj-ink focus:outline-3 focus:outline-yj-focus',
      className,
    )}
    {...props}
  >
    {children}
  </select>
));
Select.displayName = 'Select';
