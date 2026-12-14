// Maintenance queries (Task 35): 12-month retention, 30-day export cleanup, the Places 30-day
// refresh/purge and mailbox deliverability counts. Suppression rows are never touched: this
// module has no statement that reads or writes the `suppression` table.
import { and, eq, isNull, lt, sql } from 'drizzle-orm';
import { mergeField } from '@leadgen/core/dedupe';
import type { FieldSource } from '@leadgen/core/domain';
import { toE164 } from '@leadgen/core/format';
import { appSetting, company, exportLog, mailbox } from '../schema';
import type { DbOrTx } from './activity';

export const RETENTION_MONTHS = 12;
const EXPORT_RETENTION_DAYS = 30;
const PLACES_REFRESH_DAYS = 30;
const DAY_MS = 86_400_000;

export const DELIVERABILITY = {
  minSends: 20,
  windowDays: 7,
  pauseBounce: 0.05,
  pauseComplaint: 0.003,
  warnBounce: 0.02,
  warnComplaint: 0.001,
} as const;

/** The part of PlaceDetails (@leadgen/integrations/places) that is stored; db does not depend on integrations. */
export interface PlaceDetailsFields {
  displayName: string;
  formattedAddress: string | null;
  nationalPhoneNumber: string | null;
}

const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * DAY_MS);

/** Leads not won whose last activity (or creation, with none) is older than 12 months. */
export async function expiredLeads(
  db: DbOrTx,
  now: Date,
): Promise<{ leadId: string; companyId: string }[]> {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - RETENTION_MONTHS);
  const { rows } = await db.execute<{ lead_id: string; company_id: string }>(sql`
    SELECT l.id AS lead_id, l.company_id
    FROM lead l
    WHERE l.stage <> 'won'
      AND coalesce((SELECT max(a.at) FROM activity a WHERE a.lead_id = l.id), l.created_at)
          < ${cutoff.toISOString()}::timestamptz
    ORDER BY l.created_at, l.id`);
  return rows.map((r) => ({ leadId: r.lead_id, companyId: r.company_id }));
}

/**
 * Delete the leads (activity, messages, drafts, score events, ... cascade), then every company
 * of those leads that has no lead left (contacts and audits cascade). `companies` lists the
 * deleted company ids.
 */
export async function deleteLeadsAndOrphans(
  db: DbOrTx,
  leadIds: string[],
): Promise<{ leads: number; companies: string[] }> {
  if (leadIds.length === 0) return { leads: 0, companies: [] };
  const list = sql.join(
    leadIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const deleted = await db.execute<{ company_id: string }>(
    sql`DELETE FROM lead WHERE id IN (${list}) RETURNING company_id`,
  );
  const companyIds = [...new Set(deleted.rows.map((r) => r.company_id))];
  if (companyIds.length === 0) return { leads: 0, companies: [] };
  const orphans = await db.execute<{ id: string }>(sql`
    DELETE FROM company c
    WHERE c.id IN (${sql.join(
      companyIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})
      AND NOT EXISTS (SELECT 1 FROM lead l WHERE l.company_id = c.id)
    RETURNING c.id`);
  return { leads: deleted.rows.length, companies: orphans.rows.map((r) => r.id) };
}

export async function expiredExports(
  db: DbOrTx,
  now: Date,
): Promise<{ id: string; filePath: string | null }[]> {
  return db
    .select({ id: exportLog.id, filePath: exportLog.filePath })
    .from(exportLog)
    .where(
      and(lt(exportLog.at, daysBefore(now, EXPORT_RETENTION_DAYS)), isNull(exportLog.deletedAt)),
    )
    .orderBy(exportLog.at);
}

export async function markExportDeleted(db: DbOrTx, id: string, now: Date): Promise<void> {
  await db.update(exportLog).set({ deletedAt: now }).where(eq(exportLog.id, id));
}

const hasPlacesField = sql`(${company.nameSource} = 'places' OR ${company.phoneSource} = 'places' OR ${company.addressSource} = 'places')`;
const refreshedAt = sql`coalesce(${company.lastRefreshedAt}, ${company.firstSeenAt})`;

/** Companies with a places-sourced field not refreshed for 30 days, oldest first. */
export async function stalePlacesCompanies(
  db: DbOrTx,
  now: Date,
  limit: number,
): Promise<{ id: string; placeId: string; country: string; city: string | null }[]> {
  const rows = await db
    .select({
      id: company.id,
      placeId: company.placeId,
      country: company.country,
      city: company.city,
    })
    .from(company)
    .where(
      and(
        sql`${company.placeId} IS NOT NULL`,
        hasPlacesField,
        sql`${refreshedAt} < ${daysBefore(now, PLACES_REFRESH_DAYS).toISOString()}::timestamptz`,
      ),
    )
    .orderBy(refreshedAt, company.id)
    .limit(limit);
  return rows.map((r) => ({ ...r, placeId: r.placeId! }));
}

const placeholderName = (c: { city: string | null; country: string }) =>
  `Business in ${c.city ?? c.country}`;

/**
 * Apply a Places Details refresh to the working copies. Values with source 'places' are
 * replaced; manual (and website) values win through mergeField. `d` null (the place is gone)
 * blanks the places-sourced phone and address and renames a places-sourced name to
 * `Business in <city>`. Either way last_refreshed_at becomes `now`. place_id is kept.
 */
export async function refreshPlacesFields(
  db: DbOrTx,
  companyId: string,
  d: PlaceDetailsFields | null,
  now: Date,
): Promise<void> {
  const [c] = await db.select().from(company).where(eq(company.id, companyId)).for('update');
  if (!c) return;
  if (d === null) {
    await db
      .update(company)
      .set({
        ...(c.nameSource === 'places' ? { name: placeholderName(c) } : {}),
        ...(c.phoneSource === 'places' ? { phoneE164: null, phoneSource: null } : {}),
        ...(c.addressSource === 'places' ? { addressText: null, addressSource: null } : {}),
        lastRefreshedAt: now,
      })
      .where(eq(company.id, companyId));
    return;
  }
  const inc = (value: string | null) => ({ value, source: 'places' as FieldSource });
  const name = mergeField(
    { value: c.name as string | null, source: c.nameSource },
    inc(d.displayName),
  );
  const phone = mergeField(
    { value: c.phoneE164, source: c.phoneSource },
    inc(d.nationalPhoneNumber ? toE164(d.nationalPhoneNumber, c.country) : null),
  );
  const address = mergeField(
    { value: c.addressText, source: c.addressSource },
    inc(d.formattedAddress),
  );
  await db
    .update(company)
    .set({
      name: name.value ?? c.name,
      nameSource: name.source ?? c.nameSource,
      phoneE164: phone.value,
      phoneSource: phone.source,
      addressText: address.value,
      addressSource: address.source,
      lastRefreshedAt: now,
    })
    .where(eq(company.id, companyId));
}

/**
 * Blank the places-sourced fields of every company still not refreshed for 30 days (Places
 * terms). Manual values stay. Returns the number of companies changed.
 */
export async function purgeStalePlacesFields(db: DbOrTx, now: Date): Promise<number> {
  const placeholder = sql`'Business in ' || coalesce(${company.city}, ${company.country})`;
  const res = await db.execute(sql`
    UPDATE company SET
      name = CASE WHEN name_source = 'places' THEN ${placeholder} ELSE name END,
      phone_e164 = CASE WHEN phone_source = 'places' THEN NULL ELSE phone_e164 END,
      phone_source = CASE WHEN phone_source = 'places' THEN NULL ELSE phone_source END,
      address_text = CASE WHEN address_source = 'places' THEN NULL ELSE address_text END,
      address_source = CASE WHEN address_source = 'places' THEN NULL ELSE address_source END
    WHERE coalesce(last_refreshed_at, first_seen_at) < ${daysBefore(now, PLACES_REFRESH_DAYS).toISOString()}::timestamptz
      AND (
        (name_source = 'places' AND name <> ${placeholder})
        OR (phone_source = 'places' AND phone_e164 IS NOT NULL)
        OR (address_source = 'places' AND address_text IS NOT NULL)
      )`);
  return res.rowCount ?? 0;
}

export interface MailboxDeliverability {
  id: string;
  paused: boolean;
  pausedReason: string | null;
  sends: number;
  hardBounces: number;
  complaints: number;
}

/** Per mailbox: sends, hard bounces and complaints over the last DELIVERABILITY.windowDays. */
export async function mailboxDeliverability(
  db: DbOrTx,
  now: Date,
): Promise<MailboxDeliverability[]> {
  const since = daysBefore(now, DELIVERABILITY.windowDays).toISOString();
  const { rows } = await db.execute<{
    id: string;
    paused: boolean;
    paused_reason: string | null;
    sends: number;
    hard_bounces: number;
    complaints: number;
  }>(sql`
    SELECT mb.id, mb.paused, mb.paused_reason,
      count(m.id) FILTER (WHERE m.direction = 'out' AND m.sent_at >= ${since}::timestamptz)::int AS sends,
      count(m.id) FILTER (WHERE m.direction = 'in' AND m.is_bounce AND m.bounce_type = 'hard'
        AND coalesce(m.received_at, m.sent_at) >= ${since}::timestamptz)::int AS hard_bounces,
      count(m.id) FILTER (WHERE m.direction = 'in' AND m.is_complaint
        AND coalesce(m.received_at, m.sent_at) >= ${since}::timestamptz)::int AS complaints
    FROM mailbox mb
    LEFT JOIN message m ON m.mailbox_id = mb.id
    GROUP BY mb.id, mb.paused, mb.paused_reason
    ORDER BY mb.id`);
  return rows.map((r) => ({
    id: r.id,
    paused: r.paused,
    pausedReason: r.paused_reason,
    sends: r.sends,
    hardBounces: r.hard_bounces,
    complaints: r.complaints,
  }));
}

export async function pauseMailbox(db: DbOrTx, id: string, reason: string): Promise<void> {
  await db.update(mailbox).set({ paused: true, pausedReason: reason }).where(eq(mailbox.id, id));
}

/** Records today's (UTC) warning for a mailbox; false when one was already recorded. */
export async function markWarnedToday(db: DbOrTx, mailboxId: string, now: Date): Promise<boolean> {
  const key = `deliverability_warned.${mailboxId}.${now.toISOString().slice(0, 10)}`;
  const rows = await db
    .insert(appSetting)
    .values({ key, value: { at: now.toISOString() }, updatedAt: now })
    .onConflictDoNothing()
    .returning({ key: appSetting.key });
  return rows.length === 1;
}
