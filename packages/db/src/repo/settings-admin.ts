// Read helpers for the Settings page and mailbox health (Task 33).
import { and, asc, eq, gte, notInArray, sql } from 'drizzle-orm';
import { localParts, zonedTimeToUtc } from '@leadgen/core/compliance';
import type { Role } from '@leadgen/core/domain';
import { appSetting, lead, mailbox, message, scoringConfig, user } from '../schema';
import type { DbOrTx } from './activity';

export async function listUsers(db: DbOrTx): Promise<{ id: string; email: string; role: Role }[]> {
  return db
    .select({ id: user.id, email: user.email, role: user.role })
    .from(user)
    .orderBy(asc(user.email));
}

/** Ids of leads whose stage is not won, lost or disqualified. */
export async function openLeadIds(db: DbOrTx): Promise<string[]> {
  const rows = await db
    .select({ id: lead.id })
    .from(lead)
    .where(notInArray(lead.stage, ['won', 'lost', 'disqualified']))
    .orderBy(asc(lead.id));
  return rows.map((r) => r.id);
}

/** Same market time zones the send gate uses for its daily counters. */
const MARKET_TZ: Record<string, string> = { IN: 'Asia/Kolkata', US: 'America/New_York' };

export interface MailboxStatusRow {
  id: string;
  country: string;
  provider: string;
  fromAddress: string;
  paused: boolean;
  pausedReason: string | null;
  lastPolledAt: Date | null;
  dailyNewContactCap: number;
  sentToday: number;
}

/** Every mailbox with the outbound mail it sent since its market's local midnight. */
export async function mailboxStatus(
  db: DbOrTx,
  now: Date = new Date(),
): Promise<MailboxStatusRow[]> {
  const boxes = await db.select().from(mailbox).orderBy(asc(mailbox.id));
  const out: MailboxStatusRow[] = [];
  for (const m of boxes) {
    const tz = MARKET_TZ[m.country] ?? 'UTC';
    const midnight = zonedTimeToUtc(localParts(now, tz).isoDate, 0, tz);
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(message)
      .where(
        and(
          eq(message.mailboxId, m.id),
          eq(message.direction, 'out'),
          gte(message.sentAt, midnight),
        ),
      );
    out.push({
      id: m.id,
      country: m.country,
      provider: m.provider,
      fromAddress: m.fromAddress,
      paused: m.paused,
      pausedReason: m.pausedReason,
      lastPolledAt: m.lastPolledAt,
      dailyNewContactCap: m.dailyNewContactCap,
      sentToday: row?.n ?? 0,
    });
  }
  return out;
}

export type KillSwitchState = 'on' | 'off' | 'missing' | 'invalid';

/**
 * The kill switch as the send gate sees it (fail closed): only an explicit
 * `{ engaged: false }` means off; a missing or invalid row counts as engaged.
 * `state` says why, so the page can offer a one-click turn off.
 */
export async function killSwitchStatus(
  db: DbOrTx,
): Promise<{ engaged: boolean; state: KillSwitchState }> {
  const [row] = await db
    .select({ value: appSetting.value })
    .from(appSetting)
    .where(eq(appSetting.key, 'kill_switch'))
    .limit(1);
  if (!row) return { engaged: true, state: 'missing' };
  const v = row.value;
  const engaged = v !== null && typeof v === 'object' ? (v as { engaged?: unknown }).engaged : null;
  if (engaged === false) return { engaged: false, state: 'off' };
  if (engaged === true) return { engaged: true, state: 'on' };
  return { engaged: true, state: 'invalid' };
}

/** The config stored as `version`; null when there is no such version. */
export async function getScoringConfigVersion(
  db: DbOrTx,
  version: number,
): Promise<{ version: number; note: string | null; config: unknown } | null> {
  const [row] = await db.select().from(scoringConfig).where(eq(scoringConfig.version, version));
  return row ? { version: row.version, note: row.note, config: row.config } : null;
}

/** Version 0: no stored version is active, so scoring uses DEFAULT_SCORING_CONFIG. */
export async function deactivateScoringConfigs(db: DbOrTx): Promise<void> {
  await db.update(scoringConfig).set({ isActive: false }).where(eq(scoringConfig.isActive, true));
}
