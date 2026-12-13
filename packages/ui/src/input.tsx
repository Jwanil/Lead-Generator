import type { InputHTMLAttributes } from 'react';
import { cn } from './cn';

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900',
        'placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-offset-1',
        'focus-visible:outline-blue-600 disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}
