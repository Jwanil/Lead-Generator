import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { Button } from '@leadgen/ui';
import { auth, signOut } from '@/auth';
import { SidebarNav } from '@/components/sidebar-nav';
import { TRPCReactProvider } from '@/lib/trpc/client';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const [t, app, session] = await Promise.all([
    getTranslations('Nav'),
    getTranslations('App'),
    auth(),
  ]);

  return (
    <div className="flex min-h-screen">
      <aside className="w-56 shrink-0 border-r border-slate-200 bg-white">
        <div className="px-6 py-4 text-base font-semibold">{app('name')}</div>
        <SidebarNav />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-end gap-3 border-b border-slate-200 bg-white px-6 py-3">
          <span className="text-sm text-slate-600">{session?.user?.email}</span>
          <form
            action={async () => {
              'use server';
              await signOut({ redirectTo: '/sign-in' });
            }}
          >
            <Button type="submit" variant="outline">
              {t('signOut')}
            </Button>
          </form>
        </header>
        <main className="flex-1 p-6">
          <TRPCReactProvider>{children}</TRPCReactProvider>
        </main>
      </div>
    </div>
  );
}
