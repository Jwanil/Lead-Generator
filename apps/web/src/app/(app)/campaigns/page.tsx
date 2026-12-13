import { CampaignsView } from '@/components/campaigns/campaigns-view';
import { auth } from '@/auth';

export const dynamic = 'force-dynamic';

export default async function CampaignsPage() {
  const session = await auth();
  const role = session?.user?.role;
  return <CampaignsView canEdit={role === 'admin' || role === 'reviewer'} />;
}
