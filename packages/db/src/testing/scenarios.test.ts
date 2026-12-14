import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SCORING_CONFIG, scoreLead } from '@leadgen/core/scoring';
import { buildScoringInput } from '../repo/scoring-input';
import { createTestDb, insertMessage, insertUser, resetData, seedContactedLead } from './index';

const { db, pool } = createTestDb();

beforeEach(async () => {
  await resetData(db);
});
afterAll(async () => {
  await pool.end();
});

describe.each(['US', 'IN'] as const)('seedContactedLead (%s)', (country) => {
  it('scores fit 60, conversion 48, grade D before a reply, then C after an interested price question', async () => {
    const admin = await insertUser(db, 'admin');
    const s = await seedContactedLead(db, country, {
      rfcMessageId: `<${country}1@outreach.example>`,
      adminId: admin.id,
    });
    const before = await buildScoringInput(db, s.leadId);
    const r = scoreLead(before!.input, DEFAULT_SCORING_CONFIG);
    expect([r.fit, r.conversion, r.grade]).toEqual([60, 48, 'D']);

    await insertMessage(db, {
      leadId: s.leadId,
      direction: 'in',
      contactId: s.contactId,
      classification: {
        intent: 'interested',
        sentiment: 'positive',
        asks: { price: true, timeline: false, scope: false },
        budget_mentioned: false,
        decision_maker_present: false,
        not_now_until: null,
        objections: [],
        language: 'en',
        non_english: false,
        suggested_next_action: 'reply',
        suggested_reply: null,
        wants_whatsapp: false,
        wants_meeting_link: false,
      },
    });
    const after = await buildScoringInput(db, s.leadId);
    const r2 = scoreLead(after!.input, DEFAULT_SCORING_CONFIG);
    expect([r2.engagement, r2.conversion, r2.grade]).toEqual([55, 57, 'C']);
  });
});
