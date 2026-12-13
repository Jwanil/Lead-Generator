// Campaign admin persistence (Task 26): list with yield, create, status changes.
import { eq, sql } from 'drizzle-orm';
import type { LeadStage, NeedService } from '@leadgen/core/domain';
import { campaign, lead } from '../schema';
import type { DbOrTx } from './activity';
import type { DiscoverySummary } from './discovery';

export interface CampaignYield {
  leads: number;
  gradeA: number;
  gradeB: number;
  qualified: number;
  contacted: number;
  replied: number;
  meetings: number;
  won: number;
}

export interface CampaignInputRow {
  name: string;
  country: string;
  industries: string[];
  placeTypes: string[];
  locations: { city: string; region?: string | undefined; radiusM?: number | undefined }[];
  radiusM: number | null;
  servicesFocus: NeedService[];
  dailySendCap: number | null;
}

export interface CampaignListRow {
  id: string;
  name: string;
  country: string;
  status: string;
  lastDiscoveredAt: Date | null;
  lastDiscovery: DiscoverySummary | null;
  yield: CampaignYield;
}

const sqlList = (stages: LeadStage[]) =>
  sql.join(
    stages.map((s) => sql`${s}`),
    sql`, `,
  );
const AT_QUALIFIED: LeadStage[] = [
  'qualified',
  'approved_to_contact',
  'contacted',
  'replied',
  'meeting_booked',
  'proposal_sent',
  'won',
];
const AT_CONTACTED: LeadStage[] = [
  'contacted',
  'replied',
  'meeting_booked',
  'proposal_sent',
  'won',
];
const AT_REPLIED: LeadStage[] = ['replied', 'meeting_booked', 'proposal_sent', 'won'];
const AT_MEETING: LeadStage[] = ['meeting_booked', 'proposal_sent', 'won'];

export async function listCampaigns(db: DbOrTx): Promise<CampaignListRow[]> {
  const count = (cond: ReturnType<typeof sql>) => sql<number>`count(*) filter (where ${cond})::int`;
  const y = db
    .select({
      campaignId: lead.campaignId,
      leads: sql<number>`count(*)::int`.as('leads'),
      gradeA: count(sql`${lead.grade} = 'A'`).as('grade_a'),
      gradeB: count(sql`${lead.grade} = 'B'`).as('grade_b'),
      qualified: count(sql`${lead.stage} in (${sqlList(AT_QUALIFIED)})`).as('qualified'),
      contacted: count(sql`${lead.stage} in (${sqlList(AT_CONTACTED)})`).as('contacted'),
      replied: count(sql`${lead.stage} in (${sqlList(AT_REPLIED)})`).as('replied'),
      meetings: count(sql`${lead.stage} in (${sqlList(AT_MEETING)})`).as('meetings'),
      won: count(sql`${lead.stage} = 'won'`).as('won'),
    })
    .from(lead)
    .groupBy(lead.campaignId)
    .as('y');
  const rows = await db
    .select({
      id: campaign.id,
      name: campaign.name,
      country: campaign.country,
      status: campaign.status,
      lastDiscoveredAt: campaign.lastDiscoveredAt,
      lastDiscovery: campaign.lastDiscovery,
      leads: y.leads,
      gradeA: y.gradeA,
      gradeB: y.gradeB,
      qualified: y.qualified,
      contacted: y.contacted,
      replied: y.replied,
      meetings: y.meetings,
      won: y.won,
    })
    .from(campaign)
    .leftJoin(y, eq(y.campaignId, campaign.id))
    .orderBy(sql`${campaign.createdAt} desc`, campaign.name);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    country: r.country,
    status: r.status,
    lastDiscoveredAt: r.lastDiscoveredAt,
    lastDiscovery: (r.lastDiscovery as DiscoverySummary | null) ?? null,
    yield: {
      leads: r.leads ?? 0,
      gradeA: r.gradeA ?? 0,
      gradeB: r.gradeB ?? 0,
      qualified: r.qualified ?? 0,
      contacted: r.contacted ?? 0,
      replied: r.replied ?? 0,
      meetings: r.meetings ?? 0,
      won: r.won ?? 0,
    },
  }));
}

export async function getCampaign(
  db: DbOrTx,
  id: string,
): Promise<typeof campaign.$inferSelect | null> {
  const [row] = await db.select().from(campaign).where(eq(campaign.id, id)).limit(1);
  return row ?? null;
}

/** Inserts a campaign with status 'draft'; returns its id. */
export async function createCampaign(
  db: DbOrTx,
  input: CampaignInputRow,
  userId: string,
): Promise<string> {
  const [row] = await db
    .insert(campaign)
    .values({ ...input, status: 'draft', createdBy: userId })
    .returning({ id: campaign.id });
  return row!.id;
}

/** Edits a campaign's definition (not its status). */
export async function updateCampaign(
  db: DbOrTx,
  id: string,
  input: CampaignInputRow,
): Promise<boolean> {
  const rows = await db
    .update(campaign)
    .set(input)
    .where(eq(campaign.id, id))
    .returning({ id: campaign.id });
  return rows.length > 0;
}

export async function setCampaignStatus(
  db: DbOrTx,
  id: string,
  status: 'active' | 'paused' | 'archived',
): Promise<void> {
  await db.update(campaign).set({ status }).where(eq(campaign.id, id));
}
