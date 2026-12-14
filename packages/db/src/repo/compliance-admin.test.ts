import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  activity,
  audit,
  company,
  consent,
  contact,
  countryPolicy,
  dataRequest,
  draft,
  holiday,
  lead,
  mailbox,
  meeting,
  message,
} from '../schema';
import {
  createTestDb,
  insertCompanyLead,
  insertContact,
  insertDraft,
  insertMessage,
  insertUser,
  resetData,
  reviewPolicies,
  type Preset,
} from '../testing';
import { recordActivity } from './activity';
import {
  accessBundleRows,
  addHoliday,
  createDataRequest,
  deleteHoliday,
  eraseSubject,
  listHolidays,
  listSuppressions,
  markPolicyReviewed,
  updateMailbox,
  updatePolicy,
} from './compliance-admin';
import { loadPolicy } from './compliance';
import { addSuppression, suppressionStatus } from './suppression';

const { db, pool } = createTestDb();
beforeEach(() => resetData(db));
afterAll(() => pool.end());

const NOW = new Date('2026-12-14T10:00:00Z');
const uniq = () => Math.random().toString(36).slice(2, 10);

describe('listSuppressions', () => {
  it('searches by email or domain and pages 50 at a time, newest first', async () => {
    const tag = uniq();
    await addSuppression(db, { email: `a-${tag}@list.example`, reason: 'manual' });
    await addSuppression(db, { domain: `${tag}.example`, reason: 'legal_request' });
    const hit = await listSuppressions(db, { q: tag.toUpperCase(), page: 1 });
    expect(hit.total).toBe(2);
    expect(hit.rows.map((r) => r.reason).sort()).toEqual(['legal_request', 'manual']);
    const none = await listSuppressions(db, { q: `zz-${tag}`, page: 1 });
    expect(none).toEqual({ rows: [], total: 0 });
    const page2 = await listSuppressions(db, { q: tag, page: 2 });
    expect(page2.rows).toEqual([]);
    expect(page2.total).toBe(2);
  });
});

describe('createDataRequest', () => {
  it('lower-cases and sets due_at to received + 30 days', async () => {
    const id = await createDataRequest(
      db,
      { kind: 'access', email: 'Owner@Clinic.Example', country: 'IN' },
      NOW,
    );
    const [r] = await db.select().from(dataRequest).where(eq(dataRequest.id, id));
    expect(r!.email).toBe('owner@clinic.example');
    expect(r!.status).toBe('open');
    expect(r!.dueAt!.getTime()).toBe(NOW.getTime() + 30 * 86_400_000);
    expect(r!.receivedAt.getTime()).toBe(NOW.getTime());
  });
});

describe('accessBundleRows', () => {
  it('returns every lead linked to the email or the domain, with needs and activity', async () => {
    const tag = uniq();
    const a = await insertCompanyLead(db, 'IN', {
      company: { domain: `${tag}-a.example`, nameSource: 'website' },
    });
    const b = await insertCompanyLead(db, 'IN', {
      company: { domain: `${tag}-b.example`, nameSource: 'website' },
    });
    const other = await insertCompanyLead(db, 'IN');
    await insertContact(db, { companyId: a.company.id, email: `own-${tag}@${tag}-a.example` });
    await insertContact(db, { companyId: other.company.id });
    await recordActivity(db, { leadId: a.lead.id, actor: 'system', type: 'discovered' });
    const byEmail = await createDataRequest(
      db,
      { kind: 'access', email: `own-${tag}@${tag}-a.example`, country: 'IN' },
      NOW,
    );
    const rowsA = await accessBundleRows(db, byEmail);
    expect(rowsA.map((r) => r.leadId)).toEqual([a.lead.id]);
    expect(rowsA[0]!.activity.map((x) => x.type)).toEqual(['discovered']);
    expect(rowsA[0]!.contacts[0]!.email).toBe(`own-${tag}@${tag}-a.example`);
    const byDomain = await createDataRequest(
      db,
      { kind: 'access', domain: `${tag}-b.example`, country: 'IN' },
      NOW,
    );
    expect((await accessBundleRows(db, byDomain)).map((r) => r.leadId)).toEqual([b.lead.id]);
  });
});

describe('eraseSubject', () => {
  it('deletes the contact, domain companies (cascading) and inserts legal_request suppressions', async () => {
    const tag = uniq();
    const admin = await insertUser(db, 'admin');
    const a = await insertCompanyLead(db, 'US', { company: { domain: `${tag}.example` } });
    const keep = await insertCompanyLead(db, 'US');
    const email = `owner@${tag}.example`;
    await insertContact(db, { companyId: a.company.id, email });
    await insertContact(db, { companyId: a.company.id, email: `info@${tag}.example` });
    const keepContact = await insertContact(db, { companyId: keep.company.id, email });
    await recordActivity(db, { leadId: a.lead.id, actor: 'system', type: 'discovered' });
    const id = await createDataRequest(
      db,
      { kind: 'erasure', email, domain: `${tag}.example`, country: 'US' },
      NOW,
    );
    const r = await eraseSubject(db, id, admin.id, NOW);
    expect(r).toEqual({ contactsDeleted: 3, companiesDeleted: 1 });
    expect(await db.select().from(company).where(eq(company.id, a.company.id))).toHaveLength(0);
    expect(await db.select().from(lead).where(eq(lead.id, a.lead.id))).toHaveLength(0);
    expect(await db.select().from(contact).where(eq(contact.id, keepContact.id))).toHaveLength(0);
    expect(await db.select().from(company).where(eq(company.id, keep.company.id))).toHaveLength(1);
    expect(await suppressionStatus(db, email)).toEqual({ email: true, domain: true });
    const [req] = await db.select().from(dataRequest).where(eq(dataRequest.id, id));
    expect(req!.status).toBe('completed');
    expect(req!.handledBy).toBe(admin.id);
    expect(req!.completedAt!.getTime()).toBe(NOW.getTime());
  });
});

/** Rows of every public table except `skip` whose text form contains `needle` (case-insensitive). */
async function tablesContaining(needle: string, skip: string[]): Promise<Record<string, number>> {
  const tables = await db.execute<{ t: string }>(
    sql`SELECT table_name AS t FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`,
  );
  const hits: Record<string, number> = {};
  for (const { t } of tables.rows) {
    if (skip.includes(t)) continue;
    const r = await db.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM ${sql.identifier(t)} x
          WHERE position(lower(${needle}) in lower(x::text)) > 0`,
    );
    if (r.rows[0]!.n > 0) hits[t] = r.rows[0]!.n;
  }
  return hits;
}

describe.each(['IN', 'US'] as Preset[])('eraseSubject by email only (%s)', (market) => {
  it('removes their address, reply text and phone everywhere but the suppression row', async () => {
    const tag = uniq();
    const admin = await insertUser(db, 'admin');
    const a = await insertCompanyLead(db, market, { company: { domain: `${tag}.example` } });
    const other = await insertCompanyLead(db, market);
    const email = `priya-${tag}@${tag}.example`;
    const reply = `Personal reply ${tag} about my sister's clinic`;
    const phone = market === 'IN' ? `+9198${tag.length}7654321` : `+1312555${tag.length}012`;
    const subjectContact = await insertContact(db, {
      companyId: a.company.id,
      email,
      name: 'Priya',
      emailSourceUrl: `https://${tag}.example/team`,
    });
    const keepContact = await insertContact(db, {
      companyId: a.company.id,
      email: `info@${tag}.example`,
    });
    const out = await insertMessage(db, {
      leadId: a.lead.id,
      contactId: subjectContact.id,
      direction: 'out',
      fromEmail: `outreach-${market.toLowerCase()}@example.com`,
      toEmail: email,
      bodyText: `Hello Priya, we found ${email} published on your site.`,
    });
    const inbound = await insertMessage(db, {
      leadId: a.lead.id,
      contactId: subjectContact.id,
      direction: 'in',
      fromEmail: email.toUpperCase(),
      toEmail: `outreach-${market.toLowerCase()}@example.com`,
      subject: `Re: ${reply}`,
      bodyText: reply,
      classification: {
        intent: 'interested',
        sentiment: 'positive',
        suggested_reply: { subject: 'Re: hi', body: `Thanks Priya, about: ${reply}` },
      },
    });
    // Sent from their address to another lead's thread, with no contact row.
    const stray = await insertMessage(db, {
      leadId: other.lead.id,
      contactId: null,
      direction: 'in',
      fromEmail: email,
      bodyText: `${reply} (second note)`,
    });
    const replyDraft = await insertDraft(db, {
      leadId: a.lead.id,
      contactId: subjectContact.id,
      kind: 'reply',
      inReplyToMessageId: inbound.id,
      subject: 'Re: your note',
      body: `Hi Priya, thanks for: ${reply}`,
      originalBody: `Hi Priya, thanks for: ${reply}`,
    });
    const keepDraft = await insertDraft(db, { leadId: a.lead.id, contactId: keepContact.id });
    await db.insert(consent).values({
      leadId: a.lead.id,
      contactId: subjectContact.id,
      channel: 'whatsapp',
      phoneE164: phone,
      evidenceMessageId: inbound.id,
      recordedBy: admin.id,
    });
    await db.insert(meeting).values({
      leadId: a.lead.id,
      contactId: subjectContact.id,
      startsAt: NOW,
      source: 'calendar',
      calendarEventId: `evt-${tag}`,
    });
    await db.insert(audit).values({
      companyId: a.company.id,
      url: `https://${tag}.example/`,
      emailsFound: [email, `info@${tag}.example`],
      raw: { pages: [{ url: `https://${tag}.example/team`, text: `Email ${email}` }] },
    });
    await recordActivity(db, {
      leadId: a.lead.id,
      actor: 'user',
      type: 'note',
      payload: { text: `Call ${email} on Monday` },
    });
    await recordActivity(db, {
      leadId: a.lead.id,
      actor: 'user',
      type: 'note',
      payload: { text: `She wrote: ${reply}` },
    });
    await recordActivity(db, {
      leadId: a.lead.id,
      actor: 'system',
      type: 'email.sent',
      payload: { messageId: out.id, kind: 'first_touch' },
    });

    const id = await createDataRequest(db, { kind: 'erasure', email, country: market }, NOW);
    const r = await eraseSubject(db, id, admin.id, NOW);
    expect(r.contactsDeleted).toBe(1);

    // Their address, reply text and phone survive only in the suppression row (which keeps
    // them from being contacted again) and the erasure request itself.
    const keep = ['suppression', 'data_request'];
    expect(await tablesContaining(email, keep)).toEqual({});
    expect(await tablesContaining(reply, keep)).toEqual({});
    expect(await tablesContaining(phone, keep)).toEqual({});
    expect(await tablesContaining('Priya', keep)).toEqual({});
    expect(await suppressionStatus(db, email)).toMatchObject({ email: true });
    const [req] = await db.select().from(dataRequest).where(eq(dataRequest.id, id));
    expect(req!.status).toBe('completed');

    // Business records and counts stay: the company, the lead, the other contact and draft,
    // the message rows (redacted), the intent, and the activity with ids only.
    expect(await db.select().from(company).where(eq(company.id, a.company.id))).toHaveLength(1);
    expect(await db.select().from(lead).where(eq(lead.id, a.lead.id))).toHaveLength(1);
    expect(await db.select().from(contact).where(eq(contact.id, keepContact.id))).toHaveLength(1);
    expect(await db.select().from(draft).where(eq(draft.id, keepDraft.id))).toHaveLength(1);
    expect(await db.select().from(draft).where(eq(draft.id, replyDraft.id))).toHaveLength(0);
    const msgs = await db.select().from(message).where(eq(message.leadId, a.lead.id));
    expect(msgs).toHaveLength(2);
    const inRow = msgs.find((m) => m.id === inbound.id)!;
    expect(inRow.bodyText).toBeNull();
    expect(inRow.fromEmail).toBeNull();
    expect(inRow.classification).toMatchObject({ intent: 'interested', suggested_reply: null });
    const strayRow = (await db.select().from(message).where(eq(message.id, stray.id)))[0]!;
    expect([strayRow.fromEmail, strayRow.bodyText]).toEqual([null, null]);
    expect(await db.select().from(consent).where(eq(consent.leadId, a.lead.id))).toHaveLength(0);
    expect(await db.select().from(meeting).where(eq(meeting.leadId, a.lead.id))).toHaveLength(0);
    const [au] = await db.select().from(audit).where(eq(audit.companyId, a.company.id));
    expect(au!.emailsFound).toEqual([`info@${tag}.example`]);
    const acts = await db.select().from(activity).where(eq(activity.leadId, a.lead.id));
    expect(acts.map((x) => x.type)).toEqual(['email.sent']);
  });
});

describe("eraseSubject leaves other people's data alone", () => {
  it('keeps notes and audit data naming a longer address, and notes on other leads', async () => {
    const tag = uniq();
    const admin = await insertUser(db, 'admin');
    const a = await insertCompanyLead(db, 'IN', { company: { domain: `${tag}.example` } });
    const other = await insertCompanyLead(db, 'IN');
    const email = `ram@${tag}.example`;
    const longer = `sri${email}`;
    const subjectContact = await insertContact(db, { companyId: a.company.id, email });
    await insertMessage(db, {
      leadId: a.lead.id,
      contactId: subjectContact.id,
      direction: 'in',
      fromEmail: email,
      bodyText: 'Not interested',
    });
    await insertMessage(db, {
      leadId: a.lead.id,
      contactId: subjectContact.id,
      direction: 'in',
      fromEmail: email,
      bodyText: 'Please call me back tomorrow',
    });
    await recordActivity(db, {
      leadId: a.lead.id,
      actor: 'user',
      type: 'note',
      payload: { text: `Spoke with ${longer} and\n${email} today` },
    });
    await recordActivity(db, {
      leadId: a.lead.id,
      actor: 'user',
      type: 'note',
      payload: { text: `Not interested, she said` },
    });
    await recordActivity(db, {
      leadId: other.lead.id,
      actor: 'user',
      type: 'note',
      payload: { text: `Contacted ${longer}; Not interested` },
    });
    await recordActivity(db, {
      leadId: other.lead.id,
      actor: 'user',
      type: 'note',
      payload: { text: 'Please call me back tomorrow' },
    });
    await db.insert(audit).values({
      companyId: other.company.id,
      url: `https://${tag}.example/`,
      emailsFound: [longer],
      raw: { pages: [{ text: `Email ${longer}` }] },
    });
    await db.insert(audit).values({
      companyId: a.company.id,
      url: `https://${tag}.example/x`,
      emailsFound: [email],
      raw: { pages: [{ text: `Email ${longer} or\n${email}.` }] },
    });
    await db.execute(sql`INSERT INTO need_signal (lead_id, service, evidence, confidence, source)
      VALUES (${other.lead.id}, 'website', ${`Contact ${longer} and ${email.toUpperCase()}`}, 0.5, 'rule')`);

    const id = await createDataRequest(db, { kind: 'erasure', email, country: 'IN' }, NOW);
    await eraseSubject(db, id, admin.id, NOW);

    const texts = (await db.select({ p: activity.payload, l: activity.leadId }).from(activity)).map(
      (x) => `${x.l === a.lead.id ? 'A' : 'O'}:${(x.p as { text: string }).text}`,
    );
    expect(texts.sort()).toEqual(
      [`O:Contacted ${longer}; Not interested`, 'O:Please call me back tomorrow'].sort(),
    );
    const audits = await db.select().from(audit);
    const otherAudit = audits.find((x) => x.companyId === other.company.id)!;
    expect(otherAudit.emailsFound).toEqual([longer]);
    expect(otherAudit.raw).toEqual({ pages: [{ text: `Email ${longer}` }] });
    const ownAudit = audits.find((x) => x.companyId === a.company.id)!;
    expect(ownAudit.emailsFound).toEqual([]);
    expect(ownAudit.raw).toBeNull();
    const ev = await db.execute(sql`SELECT evidence FROM need_signal`);
    expect((ev.rows[0] as { evidence: string }).evidence).toBe(`Contact ${longer} and [erased]`);
  });
});

describe('policies and mailboxes', () => {
  it('updatePolicy clears the review; markPolicyReviewed sets it again', async () => {
    const admin = await insertUser(db, 'admin');
    await reviewPolicies(db, admin.id);
    expect((await loadPolicy(db, 'US'))!.reviewedAt).not.toBeNull();
    await updatePolicy(db, 'US', { dailyCap: 20 });
    const p = (await loadPolicy(db, 'US'))!;
    expect(p.dailyCap).toBe(20);
    expect(p.reviewedAt).toBeNull();
    expect(p.reviewedBy).toBeNull();
    await markPolicyReviewed(db, 'US', admin.id, NOW);
    const q = (await loadPolicy(db, 'US'))!;
    expect(q.reviewedBy).toBe(admin.id);
    expect(q.reviewedAt!.getTime()).toBe(NOW.getTime());
    const [in_] = await db.select().from(countryPolicy).where(eq(countryPolicy.country, 'IN'));
    expect(in_!.reviewedAt).not.toBeNull(); // other countries are untouched
  });

  it('updateMailbox pauses with a reason and clears it on resume', async () => {
    await updateMailbox(db, 'us', {
      paused: true,
      pausedReason: 'bounce spike',
      dailyNewContactCap: 12,
    });
    let [m] = await db.select().from(mailbox).where(eq(mailbox.id, 'us'));
    expect([m!.paused, m!.pausedReason, m!.dailyNewContactCap]).toEqual([true, 'bounce spike', 12]);
    await updateMailbox(db, 'us', { paused: false });
    [m] = await db.select().from(mailbox).where(eq(mailbox.id, 'us'));
    expect([m!.paused, m!.pausedReason]).toEqual([false, null]);
  });
});

describe('holidays', () => {
  it('merges national and admin rows; delete removes only table rows', async () => {
    const id = await addHoliday(db, { country: 'IN', date: '2027-10-29', name: 'Diwali' }, null);
    const list = await listHolidays(db, 'IN', 2027);
    expect(list.find((h) => h.date === '2027-10-29')).toMatchObject({ name: 'Diwali', id });
    const national = list.filter((h) => h.id === null);
    expect(national.length).toBeGreaterThan(0);
    await deleteHoliday(db, id);
    expect(await db.select().from(holiday)).toHaveLength(0);
    expect((await listHolidays(db, 'IN', 2027)).filter((h) => h.id === null)).toEqual(national);
  });
});
