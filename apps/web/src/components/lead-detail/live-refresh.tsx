'use client';

import { useRouter } from 'next/navigation';
import { useLiveInvalidate } from '@/lib/live-updates';

/** Re-renders the server page when activity for this lead arrives. Renders nothing. */
export function LiveRefresh({ leadId }: { leadId: string }) {
  const router = useRouter();
  useLiveInvalidate((e) => {
    if (e.leadId !== leadId) return false;
    router.refresh();
    return true;
  });
  return null;
}
