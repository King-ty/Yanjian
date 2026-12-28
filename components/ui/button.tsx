import * as React from 'react';
import { cn } from '@/lib/utils.ts';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'icon';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    { className, variant = 'secondary', size = 'md', type = 'button', ...props },
    ref,
  ) => {
    const base =
      'inline-flex items-center justify-center gap-1.5 rounded-[10px] border font-medium transition-colors focus-visible:outline-3 focus-visible:outline-yj-focus focus-visible:outline-offset-2 min-w-0 select-none';
    const variants: Record<Variant, string> = {
      primary: 'bg-yj-blue text-white border-yj-blue hover:bg-yj-blue-hover',
      secondary:
        'bg-yj-surface text-yj-body border-yj-input hover:text-yj-link hover:bg-yj-pale',
      ghost:
        'bg-transparent text-yj-muted border-transparent hover:text-yj-link hover:bg-yj-pale',
      danger: 'bg-yj-surface text-yj-warn border-yj-warn-line hover:bg-yj-warn-bg',
    };
    const sizes: Record<Size, string> = {
      sm: 'min-h-11 px-3 text-sm sm:min-h-9 sm:px-2.5',
      md: 'min-h-11 px-3.5 text-sm',
      icon: 'h-11 w-11 min-h-11 min-w-11 shrink-0 p-0 text-lg',
    };
    return (
      <button
        ref={ref}
        type={type}
        className={cn(base, variants[variant], sizes[size], className)}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';
