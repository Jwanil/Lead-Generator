import { auth } from '@/auth';
import { LeadsView } from '@/components/leads/leads-view';
import { parseLeadSearchParams } from '@/lib/lead-filters';
import { getServerCaller } from '@/lib/trpc/server';

export const dynamic = 'force-dynamic';

export default async function LeadsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) {
    for (const value of Array.isArray(v) ? v : v === undefined ? [] : [v]) sp.append(k, value);
  }
  const state = parseLeadSearchParams(sp);
  const [caller, session] = await Promise.all([getServerCaller(), auth()]);
  const [{ rows, total }, options] = await Promise.all([
    caller.leads.list(state),
    caller.leads.filterOptions(),
  ]);
  const role = session?.user?.role;
  return (
    <LeadsView
      state={state}
      rows={rows}
      total={total}
      options={options}
      canAct={role === 'admin' || role === 'reviewer' || role === 'sales'}
    />
  );
}
