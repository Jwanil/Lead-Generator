'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { cn } from '@leadgen/ui';
import { navItems } from './nav';

export function SidebarNav() {
  const t = useTranslations('Nav');
  const pathname = usePathname();

  return (
    <nav aria-label={t('label')} className="flex flex-col gap-1 p-3">
      {navItems.map((item) => {
        const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
        return (
          <Link
            key={item.key}
            href={item.href}
            // Prefetch responses re-issue the session cookie via the proxy; one in flight during
            // sign-out can resurrect the session after the deletion.
            prefetch={false}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'rounded-md px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100',
              'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600',
              active && 'bg-slate-900 text-white hover:bg-slate-900',
            )}
          >
            {t(item.key)}
          </Link>
        );
      })}
    </nav>
  );
}
