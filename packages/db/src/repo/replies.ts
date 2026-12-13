// Reply classification, A-grade notification and calendar-booking helpers (Task 25).
import { and, desc, eq, sql } from 'drizzle-orm';
import type { Grade } from '@leadgen/core/domain';
import type { ClassifyReplyOutput } from '@leadgen/core/llm-contracts';
import { activity, appSetting, company, contact, lead, mailbox, meeting, message } from '../schema';
import type { DbOrTx } from './activity';

export interface ReplyForClassification {
  messageId: string;
  leadId: string;
  contactId: string | null;
  country: string;
  timezone: string | null;
  text: string;
  subject: string;
  classified: boolean;
  /** The saved classification when `classified`, else null. */
  classification: ClassifyReplyOutput | null;
  /** The sender's address as received (lower-cased), or null. */
  fromEmail: string | null;
  nonEnglish: boolean;
  previousOutbound: string | null;
}

/** The inbound message with its lead's market and our last outbound mail; null if not an inbound message. */
export async function loadReplyForClassification(
  db: DbOrTx,
  messageId: string,
): Promise<ReplyForClassification | null> {
  const [row] = await db
    .select({
      messageId: message.id,
      leadId: message.leadId,
      contactId: message.contactId,
      country: company.country,
      timezone: company.timezone,
      text: message.bodyText,
      subject: message.subject,
      classification: message.classification,
      fromEmail: message.fromEmail,
      nonEnglish: message.nonEnglish,
    })
    .from(message)
    .innerJoin(lead, eq(lead.id, message.leadId))
    .innerJoin(company, eq(company.id, lead.companyId))
    .where(and(eq(message.id, messageId), eq(message.direction, 'in')));
  if (!row) return null;
  const [prev] = await db
    .select({ body: message.bodyText })
    .from(message)
    .where(and(eq(message.leadId, row.leadId), eq(message.direction, 'out')))
    .orderBy(desc(sql`coalesce(${message.sentAt}, ${message.receivedAt})`))
    .limit(1);
  return {
    messageId: row.messageId,
    leadId: row.leadId,
    contactId: row.contactId,
    country: row.country,
    timezone: row.timezone,
    text: row.text ?? '',
    subject: row.subject ?? '',
    classified: row.classification !== null,
    classification: (row.classification as ClassifyReplyOutput | null) ?? null,
    fromEmail: row.fromEmail?.trim().toLowerCase() || null,
    nonEnglish: row.nonEnglish,
    previousOutbound: prev?.body ?? null,
  };
}

/** True when the address is one of our own mailbox addresses (sender or unsubscribe). */
export async function isOwnMailboxAddress(db: DbOrTx, email: string): Promise<boolean> {
  const e = email.trim().toLowerCase();
  const [row] = await db
    .select({ id: mailbox.id })
    .from(mailbox)
    .where(sql`lower(${mailbox.fromAddress}) = ${e} OR lower(${mailbox.unsubscribeAddress}) = ${e}`)
    .limit(1);
  return Boolean(row);
}

export async function saveClassification(
  db: DbOrTx,
  messageId: string,
  c: ClassifyReplyOutput,
  meta: { model: string; provider: string; promptVersion: string },
): Promise<void> {
  await db
    .update(message)
    .set({
      classification: c,
      model: meta.model,
      provider: meta.provider,
      promptVersion: meta.promptVersion,
      detectedLanguage: c.language,
      nonEnglish: c.non_english,
      ...(c.intent === 'complaint' ? { isComplaint: true } : {}),
      ...(c.intent === 'auto_reply' ? { isAutoReply: true } : {}),
    })
    .where(eq(message.id, messageId));
}

export async function setNextAction(db: DbOrTx, leadId: string, at: Date | null): Promise<void> {
  await db
    .update(lead)
    .set({ nextActionAt: at, updatedAt: sql`now()` })
    .where(eq(lead.id, leadId));
}

/** Marks the contact (never reverts it). The suppression row is added by the caller. */
export async function setContactStatus(
  db: DbOrTx,
  contactId: string,
  status: 'unsubscribed' | 'do_not_contact',
): Promise<{ email: string } | null> {
  const [row] = await db
    .update(contact)
    .set({ status })
    .where(eq(contact.id, contactId))
    .returning({ email: contact.email });
  return row ?? null;
}

export async function notificationLabel(
  db: DbOrTx,
  leadId: string,
): Promise<{
  label: string;
  grade: Grade | null;
  conversion: number | null;
  intent: string | null;
}> {
  const [row] = await db
    .select({
      name: company.name,
      nameSource: company.nameSource,
      city: company.city,
      country: company.country,
      grade: lead.grade,
      conversion: lead.conversionScore,
    })
    .from(lead)
    .innerJoin(company, eq(company.id, lead.companyId))
    .where(eq(lead.id, leadId));
  if (!row) throw new Error(`lead not found: ${leadId}`);
  const [msg] = await db
    .select({ classification: message.classification })
    .from(message)
    .where(
      and(
        eq(message.leadId, leadId),
        eq(message.direction, 'in'),
        sql`${message.classification} is not null`,
      ),
    )
    .orderBy(desc(message.receivedAt))
    .limit(1);
  const intent = (msg?.classification as { intent?: string } | null)?.intent ?? null;
  // Places names are never shown outside the Places UI: use the city instead.
  const label = row.nameSource === 'places' ? `Lead in ${row.city ?? row.country}` : row.name;
  return { label, grade: (row.grade as Grade | null) ?? null, conversion: row.conversion, intent };
}

/** Whether a notification.sent activity for this message exists (notify is idempotent). */
export async function notificationSent(
  db: DbOrTx,
  leadId: string,
  messageId: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: activity.id })
    .from(activity)
    .where(
      and(
        eq(activity.leadId, leadId),
        eq(activity.type, 'notification.sent'),
        sql`${activity.payload}->>'messageId' = ${messageId}`,
      ),
    )
    .limit(1);
  return rows.length > 0;
}

const CURSOR_KEY = 'calendar_cursor';

export async function calendarCursor(db: DbOrTx): Promise<Date | null> {
  const [row] = await db.select().from(appSetting).where(eq(appSetting.key, CURSOR_KEY));
  const at = (row?.value as { at?: string } | undefined)?.at;
  const d = at ? new Date(at) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
}

export async function saveCalendarCursor(db: DbOrTx, at: Date): Promise<void> {
  const value = { at: at.toISOString() };
  await db
    .insert(appSetting)
    .values({ key: CURSOR_KEY, value })
    .onConflictDoUpdate({
      target: appSetting.key,
      set: { value, updatedAt: sql`now()` },
    });
}

/** Most recent lead we sent mail to at this address. */
export async function leadForAttendee(
  db: DbOrTx,
  email: string,
): Promise<{ leadId: string; contactId: string } | null> {
  const [row] = await db
    .select({ leadId: message.leadId, contactId: contact.id })
    .from(message)
    .innerJoin(contact, eq(contact.id, message.contactId))
    .where(
      and(
        eq(message.direction, 'out'),
        sql`lower(${contact.email}) = ${email.trim().toLowerCase()}`,
      ),
    )
    .orderBy(desc(sql`coalesce(${message.sentAt}, ${message.receivedAt})`))
    .limit(1);
  return row ?? null;
}

/** false when this calendar event is already recorded. */
export async function recordMeeting(
  db: DbOrTx,
  m: {
    leadId: string;
    contactId: string | null;
    startsAt: Date;
    source: 'calendar' | 'manual';
    calendarEventId: string | null;
  },
): Promise<boolean> {
  const rows = await db
    .insert(meeting)
    .values(m)
    .onConflictDoNothing({ target: meeting.calendarEventId })
    .returning({ id: meeting.id });
  return rows.length > 0;
}
