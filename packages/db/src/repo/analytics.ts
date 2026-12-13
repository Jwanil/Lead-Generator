// Dashboard analytics (Task 31): read-only aggregates for Overview and Analytics.
import { sql, type SQL } from 'drizzle-orm';
import {
  GRADES,
  LEAD_STAGES,
  NEED_SERVICES,
  type Grade,
  type LeadStage,
  type NeedService,
} from '@leadgen/core/domain';
import type { ProviderBudget } from '@leadgen/core/usage';
import type { DbOrTx } from './activity';
import { getApiBudgets } from './settings';

export type Market = 'ALL' | 'IN' | 'US' | (string & {});

export interface Kpis {
  discovered: number;
  qualified: number;
  contacted: number;
  replied: number;
  positiveReplied: number;
  replyRate: number | null;
  positiveReplyRate: number | null;
  meetings: number;
  won: number;
  apiSpendUsd: number;
  costPerLeadUsd: number | null;
  costPerMeetingUsd: number | null;
}

export interface YieldCounts {
  leads: number;
  gradeA: number;
  gradeB: number;
  contacted: number;
  replied: number;
  meetings: number;
  won: number;
}

export interface DeliverabilityStats {
  mailboxId: string;
  sends: number;
  hardBounces: number;
  complaints: number;
  bounceRate: number | null;
  complaintRate: number | null;
}

const POSITIVE_INTENTS = ['interested', 'meeting_request', 'question'];

/** `true` for ALL, else the company/campaign country must equal the market. */
function marketIs(country: SQL, market: Market): SQL {
  return market === 'ALL' ? sql`true` : sql`${country} = ${market}`;
}

const ts = (d: Date) => sql`${d.toISOString()}::timestamptz`;

async function rows<T>(db: DbOrTx, q: SQL): Promise<T[]> {
  const r = await db.execute(q);
  return r.rows as T[];
}

/** A real inbound reply: not a bounce and not an automatic reply. */
const REAL_REPLY = sql`i.direction = 'in' AND NOT i.is_bounce AND NOT i.is_auto_reply`;

const ratio = (n: number, d: number): number | null => (d > 0 ? n / d : null);

export async function overviewKpis(
  db: DbOrTx,
  a: { market: Market; from: Date; to: Date },
): Promise<Kpis> {
  const { market, from, to } = a;
  const between = (col: SQL) => sql`${col} >= ${ts(from)} AND ${col} < ${ts(to)}`;

  const [d] = await rows<{ n: number }>(
    db,
    sql`SELECT count(*)::int AS n FROM lead l JOIN company c ON c.id = l.company_id
        WHERE ${between(sql`l.created_at`)} AND ${marketIs(sql`c.country`, market)}`,
  );
  const stageTo = async (to_: string) => {
    const [r] = await rows<{ n: number }>(
      db,
      sql`SELECT count(DISTINCT x.lead_id)::int AS n FROM activity x
          JOIN lead l ON l.id = x.lead_id JOIN company c ON c.id = l.company_id
          WHERE x.type = 'stage.changed' AND x.payload->>'to' = ${to_}
            AND ${between(sql`x.at`)} AND ${marketIs(sql`c.country`, market)}`,
    );
    return r?.n ?? 0;
  };
  const [qualified, won] = await Promise.all([stageTo('qualified'), stageTo('won')]);

  const [c] = await rows<{ contacted: number; replied: number; positive: number }>(
    db,
    sql`WITH first_touch AS (
          SELECT m.lead_id, min(m.sent_at) AS at FROM message m
          WHERE m.direction = 'out' AND m.sent_at IS NOT NULL GROUP BY m.lead_id
        ), ct AS (
          SELECT ft.lead_id FROM first_touch ft
          JOIN lead l ON l.id = ft.lead_id JOIN company c ON c.id = l.company_id
          WHERE ${between(sql`ft.at`)} AND ${marketIs(sql`c.country`, market)}
        )
        SELECT count(*)::int AS contacted,
          (count(*) FILTER (WHERE EXISTS (
            SELECT 1 FROM message i WHERE i.lead_id = ct.lead_id AND ${REAL_REPLY})))::int AS replied,
          (count(*) FILTER (WHERE EXISTS (
            SELECT 1 FROM message i WHERE i.lead_id = ct.lead_id AND ${REAL_REPLY}
              AND i.classification->>'intent' IN (${sql.join(
                POSITIVE_INTENTS.map((p) => sql`${p}`),
                sql`, `,
              )}))))::int AS positive
        FROM ct`,
  );

  const [mt] = await rows<{ n: number }>(
    db,
    sql`SELECT count(*)::int AS n FROM meeting mt
        JOIN lead l ON l.id = mt.lead_id JOIN company c ON c.id = l.company_id
        WHERE ${between(sql`mt.created_at`)} AND ${marketIs(sql`c.country`, market)}`,
  );

  // Spend: ALL counts every row (including ones with no campaign); one market counts only
  // rows whose campaign belongs to it.
  const [sp] = await rows<{ usd: number }>(
    db,
    market === 'ALL'
      ? sql`SELECT coalesce(sum(u.cost_usd), 0)::float8 AS usd FROM api_usage u
            WHERE ${between(sql`u.at`)}`
      : sql`SELECT coalesce(sum(u.cost_usd), 0)::float8 AS usd FROM api_usage u
            JOIN campaign cp ON cp.id = u.campaign_id
            WHERE ${between(sql`u.at`)} AND cp.country = ${market}`,
  );

  const discovered = d?.n ?? 0;
  const contacted = c?.contacted ?? 0;
  const replied = c?.replied ?? 0;
  const positiveReplied = c?.positive ?? 0;
  const meetings = mt?.n ?? 0;
  const apiSpendUsd = sp?.usd ?? 0;
  return {
    discovered,
    qualified,
    contacted,
    replied,
    positiveReplied,
    replyRate: ratio(replied, contacted),
    positiveReplyRate: ratio(positiveReplied, contacted),
    meetings,
    won,
    apiSpendUsd,
    costPerLeadUsd: ratio(apiSpendUsd, discovered),
    costPerMeetingUsd: ratio(apiSpendUsd, meetings),
  };
}

export async function funnel(
  db: DbOrTx,
  market: Market,
): Promise<{ stage: LeadStage; count: number }[]> {
  const r = await rows<{ stage: LeadStage; n: number }>(
    db,
    sql`SELECT l.stage, count(*)::int AS n FROM lead l JOIN company c ON c.id = l.company_id
        WHERE ${marketIs(sql`c.country`, market)} GROUP BY l.stage`,
  );
  const by = new Map(r.map((x) => [x.stage, x.n]));
  return LEAD_STAGES.map((stage) => ({ stage, count: by.get(stage) ?? 0 }));
}

export async function gradeDistribution(
  db: DbOrTx,
  market: Market,
): Promise<{ grade: Grade; count: number }[]> {
  const r = await rows<{ grade: Grade; n: number }>(
    db,
    sql`SELECT l.grade, count(*)::int AS n FROM lead l JOIN company c ON c.id = l.company_id
        WHERE l.grade IS NOT NULL AND ${marketIs(sql`c.country`, market)} GROUP BY l.grade`,
  );
  const by = new Map(r.map((x) => [x.grade, x.n]));
  return GRADES.map((grade) => ({ grade, count: by.get(grade) ?? 0 }));
}

export async function campaignYield(
  db: DbOrTx,
  market: Market,
): Promise<
  { campaignId: string; name: string; country: string; yield: YieldCounts; spendUsd: number }[]
> {
  const r = await rows<{
    id: string;
    name: string;
    country: string;
    leads: number;
    grade_a: number;
    grade_b: number;
    contacted: number;
    replied: number;
    meetings: number;
    won: number;
    spend: number;
  }>(
    db,
    sql`SELECT cp.id, cp.name, cp.country,
          (SELECT count(*) FROM lead l WHERE l.campaign_id = cp.id)::int AS leads,
          (SELECT count(*) FROM lead l WHERE l.campaign_id = cp.id AND l.grade = 'A')::int AS grade_a,
          (SELECT count(*) FROM lead l WHERE l.campaign_id = cp.id AND l.grade = 'B')::int AS grade_b,
          (SELECT count(*) FROM lead l WHERE l.campaign_id = cp.id AND EXISTS (
             SELECT 1 FROM message m WHERE m.lead_id = l.id AND m.direction = 'out'
               AND m.sent_at IS NOT NULL))::int AS contacted,
          (SELECT count(*) FROM lead l WHERE l.campaign_id = cp.id AND EXISTS (
             SELECT 1 FROM message i WHERE i.lead_id = l.id AND ${REAL_REPLY}))::int AS replied,
          (SELECT count(*) FROM lead l WHERE l.campaign_id = cp.id AND EXISTS (
             SELECT 1 FROM meeting mt WHERE mt.lead_id = l.id))::int AS meetings,
          (SELECT count(*) FROM lead l WHERE l.campaign_id = cp.id AND l.stage = 'won')::int AS won,
          (SELECT coalesce(sum(u.cost_usd), 0) FROM api_usage u WHERE u.campaign_id = cp.id)::float8 AS spend
        FROM campaign cp WHERE ${marketIs(sql`cp.country`, market)}
        ORDER BY cp.created_at DESC, cp.id`,
  );
  return r.map((x) => ({
    campaignId: x.id,
    name: x.name,
    country: x.country,
    yield: {
      leads: x.leads,
      gradeA: x.grade_a,
      gradeB: x.grade_b,
      contacted: x.contacted,
      replied: x.replied,
      meetings: x.meetings,
      won: x.won,
    },
    spendUsd: x.spend,
  }));
}

export async function needBreakdown(
  db: DbOrTx,
  market: Market,
): Promise<{ service: NeedService; count: number }[]> {
  const r = await rows<{ service: NeedService; n: number }>(
    db,
    sql`SELECT ns.service, count(DISTINCT ns.lead_id)::int AS n FROM need_signal ns
        JOIN lead l ON l.id = ns.lead_id JOIN company c ON c.id = l.company_id
        WHERE ${marketIs(sql`c.country`, market)} GROUP BY ns.service`,
  );
  const order = new Map(NEED_SERVICES.map((s, i) => [s, i]));
  return r
    .map((x) => ({ service: x.service, count: x.n }))
    .sort((a, b) => b.count - a.count || order.get(a.service)! - order.get(b.service)!);
}

/** Countries that have at least one lead, for the market switch. */
export async function leadCountries(db: DbOrTx): Promise<string[]> {
  const r = await rows<{ country: string }>(
    db,
    sql`SELECT DISTINCT c.country FROM lead l JOIN company c ON c.id = l.company_id ORDER BY 1`,
  );
  return r.map((x) => x.country);
}

export async function repliesToday(db: DbOrTx, now: Date, timeZone: string): Promise<number> {
  const [r] = await rows<{ n: number }>(
    db,
    sql`WITH d AS (
          SELECT date_trunc('day', ${ts(now)} AT TIME ZONE ${timeZone}) AS local_start
        )
        SELECT count(*)::int AS n FROM message i, d
        WHERE ${REAL_REPLY}
          AND i.received_at >= (d.local_start AT TIME ZONE ${timeZone})
          AND i.received_at < ((d.local_start + interval '1 day') AT TIME ZONE ${timeZone})`,
  );
  return r?.n ?? 0;
}

/** Month-to-date (UTC month) usage against each configured budget key. */
export async function spendVsBudget(
  db: DbOrTx,
  now: Date,
): Promise<{ key: string; usedUnits: number; usedUsd: number; budget: ProviderBudget }[]> {
  const budgets = await getApiBudgets(db);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const out = [];
  for (const [key, budget] of Object.entries(budgets).sort(([a], [b]) => a.localeCompare(b))) {
    const [provider, endpoint] = key.split(':');
    const [r] = await rows<{ units: number; usd: number }>(
      db,
      sql`SELECT coalesce(sum(u.units), 0)::float8 AS units, coalesce(sum(u.cost_usd), 0)::float8 AS usd
          FROM api_usage u
          WHERE u.provider = ${provider!} AND ${endpoint ? sql`u.endpoint = ${endpoint}` : sql`true`}
            AND u.at >= ${ts(monthStart)} AND u.at <= ${ts(now)}`,
    );
    out.push({ key, usedUnits: r?.units ?? 0, usedUsd: r?.usd ?? 0, budget });
  }
  return out;
}

/** Per mailbox over the last `days` days: sends, hard bounces and complaints, with rates. */
export async function deliverabilityStats(
  db: DbOrTx,
  a: { now: Date; days: number },
): Promise<DeliverabilityStats[]> {
  const since = new Date(a.now.getTime() - a.days * 86_400_000);
  const r = await rows<{ id: string; sends: number; hard: number; complaints: number }>(
    db,
    sql`SELECT mb.id,
          (SELECT count(*) FROM message m WHERE m.mailbox_id = mb.id AND m.direction = 'out'
             AND m.sent_at >= ${ts(since)} AND m.sent_at <= ${ts(a.now)})::int AS sends,
          (SELECT count(*) FROM message m WHERE m.mailbox_id = mb.id AND m.direction = 'in'
             AND m.is_bounce AND m.bounce_type = 'hard'
             AND m.received_at >= ${ts(since)} AND m.received_at <= ${ts(a.now)})::int AS hard,
          (SELECT count(*) FROM message m WHERE m.mailbox_id = mb.id AND m.direction = 'in'
             AND m.is_complaint
             AND m.received_at >= ${ts(since)} AND m.received_at <= ${ts(a.now)})::int AS complaints
        FROM mailbox mb ORDER BY mb.id`,
  );
  return r.map((x) => ({
    mailboxId: x.id,
    sends: x.sends,
    hardBounces: x.hard,
    complaints: x.complaints,
    bounceRate: ratio(x.hard, x.sends),
    complaintRate: ratio(x.complaints, x.sends),
  }));
}
