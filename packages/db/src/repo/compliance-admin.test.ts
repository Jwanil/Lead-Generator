import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { company, contact, countryPolicy, dataRequest, holiday, lead, mailbox } from '../schema';
import {
  createTestDb,
  insertCompanyLead,
  insertContact,
  insertUser,
  resetData,
  reviewPolicies,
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
