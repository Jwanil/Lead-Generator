import { eq } from 'drizzle-orm';
import type { Db } from '../client';
import { mailbox, needSignal } from '../schema';
import { PRESETS, insertCompanyLead, insertContact, insertMessage } from './factories';

/**
 * A lead in stage `contacted` with one sent first-touch email from the country's mailbox
 * (`rfcMessageId` is its Message-ID, so a reply with that In-Reply-To threads onto it).
 * Needs and a role contact are chosen so that the default scoring config gives fit 60,
 * conversion 48 and grade D before any reply: one booking need (confidence 0.52), a small
 * business, a role email, no audit (digital maturity unknown, so level 3), category plumber/dentist.
 */
export async function seedContactedLead(
  db: Db,
  country: 'IN' | 'US',
  o: { rfcMessageId: string; adminId: string },
): Promise<{
  leadId: string;
  companyId: string;
  contactId: string;
  messageId: string;
  contactEmail: string;
}> {
  const preset = PRESETS[country];
  const { company, lead } = await insertCompanyLead(db, country, {
    campaign: true,
    company: { sizeBand: 'small' },
    lead: { stage: 'contacted', ownerUserId: o.adminId, stageChangedAt: new Date() },
  });
  await db.insert(needSignal).values({
    leadId: lead.id,
    service: 'booking',
    evidence: 'No online booking on the website',
    confidence: 0.52,
    source: 'rule',
    ruleKey: 'no_booking',
  });
  const c = await insertContact(db, { companyId: company.id });
  const [box] = await db.select().from(mailbox).where(eq(mailbox.id, preset.mailboxId));
  const sentAt = new Date(Date.now() - 24 * 3600_000);
  const m = await insertMessage(db, {
    leadId: lead.id,
    contactId: c.id,
    direction: 'out',
    mailboxId: preset.mailboxId,
    rfcMessageId: o.rfcMessageId,
    fromEmail: box?.fromAddress ?? `outreach-${preset.mailboxId}@example.com`,
    toEmail: c.email,
    toDomain: c.email.split('@')[1] ?? null,
    sentAt,
  });
  return {
    leadId: lead.id,
    companyId: company.id,
    contactId: c.id,
    messageId: m.id,
    contactEmail: c.email,
  };
}
