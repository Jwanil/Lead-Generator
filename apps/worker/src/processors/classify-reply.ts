import { ACTIVITY_TYPES } from '@leadgen/core/domain';
import { zonedTimeToUtc } from '@leadgen/core/compliance';
import { stripQuoted } from '@leadgen/core/inbound';
import { WHATSAPP_OFFER_LINE, meetingLinkLine } from '@leadgen/core/mail';
import type { ClassifyReplyOutput } from '@leadgen/core/llm-contracts';
import { addSuppression } from '@leadgen/db/repo/suppression';
import { recordActivity } from '@leadgen/db/repo/activity';
import {
  isOwnMailboxAddress,
  loadReplyForClassification,
  saveClassification,
  setContactStatus,
  setNextAction,
} from '@leadgen/db/repo/replies';
import { applyStageEvent } from '@leadgen/db/repo/stages';
import { jobIds } from '@leadgen/integrations';
import { loadPrompt, renderPrompt } from '@leadgen/prompts';
import { classifyReplyV1Schema } from '@leadgen/prompts/schemas';
import type { Processor, WorkerDeps } from '../deps';

const NO_DRAFT_INTENTS = new Set(['unsubscribe', 'complaint', 'not_interested', 'auto_reply']);
const POSITIVE_INTENTS = new Set(['interested', 'meeting_request']);
/** A reply's "later" date means 10:00 local time on that day. */
const NOT_NOW_LOCAL_MINUTES = 10 * 60;
const FALLBACK_TZ: Record<string, string> = { IN: 'Asia/Kolkata' };

/**
 * The classification attempt in this job's id, appended to the score and draft job ids: '' for
 * the first classification (`classify.<messageId>`), `.r<ms>` for an Inbox reclassify
 * (`classify.<messageId>.r<ms>`), `.j<id>` for any other id. A retry of the same job keeps its
 * id, so its follow-up jobs still dedupe; a reclassify gets fresh ones, so it rescores the lead
 * and can suggest a new reply (final review I2).
 */
export function classifyAttemptSuffix(jobId: string | undefined, messageId: string): string {
  if (!jobId) return '';
  const first = jobIds.classify(messageId);
  if (jobId === first) return '';
  if (jobId.startsWith(`${first}.`)) return jobId.slice(first.length);
  return `.j${jobId}`;
}

/**
 * Classifies one inbound reply (the reply text is untrusted data, fenced by renderPrompt),
 * saves the result, applies the DB-side actions and enqueues rescoring and, when there is a
 * suggested reply, a draft for a human to approve. Nothing here sends mail. LLM output may
 * add a suppression or close a lead; it never removes a suppression.
 */
export function createClassifyReplyProcessor(deps: WorkerDeps): Processor<'classify-reply'> {
  return async (job) => {
    const { db } = deps;
    const reply = await loadReplyForClassification(db, job.data.messageId);
    if (!reply) {
      deps.logger.warn({ messageId: job.data.messageId }, 'classify-reply: no inbound message');
      return;
    }
    const messageId = reply.messageId;
    const attempt = classifyAttemptSuffix(job.id, messageId);
    let c: ClassifyReplyOutput;
    if (reply.classified && reply.classification) {
      // A retry after a failed enqueue: the state writes are done; only the follow-up jobs remain.
      c = reply.classification;
    } else {
      const today = deps.now().toISOString().slice(0, 10);
      const rendered = renderPrompt(
        loadPrompt('classify-reply', 1),
        { country: reply.country, today },
        { reply: stripQuoted(reply.text), our_last_email: reply.previousOutbound ?? '' },
      );
      const res = await deps.integrations.llm.run(
        'classify_reply',
        rendered,
        classifyReplyV1Schema,
      );
      c = res.output;

      await db.transaction(async (tx) => {
        await saveClassification(tx, messageId, c, {
          model: res.model,
          provider: res.provider,
          promptVersion: res.promptVersion,
        });
        await recordActivity(tx, {
          leadId: reply.leadId,
          actor: 'llm',
          type: ACTIVITY_TYPES.replyClassified,
          payload: { messageId, intent: c.intent, sentiment: c.sentiment },
        });

        if (c.intent === 'unsubscribe' || c.intent === 'complaint') {
          const reason = c.intent === 'unsubscribe' ? 'unsubscribed' : 'complaint';
          let suppressed = false;
          if (reply.contactId) {
            const ct = await setContactStatus(
              tx,
              reply.contactId,
              c.intent === 'unsubscribe' ? 'unsubscribed' : 'do_not_contact',
            );
            if (ct) {
              await addSuppression(tx, { email: ct.email, reason });
              suppressed = true;
            }
          } else if (reply.fromEmail && !(await isOwnMailboxAddress(tx, reply.fromEmail))) {
            // No contact row: suppress the inbound sender address itself (never a whole domain).
            await addSuppression(tx, { email: reply.fromEmail, reason });
            suppressed = true;
          }
          if (suppressed) {
            await recordActivity(tx, {
              leadId: reply.leadId,
              actor: 'llm',
              type: ACTIVITY_TYPES.suppressed,
              payload: { messageId, reason: c.intent },
            });
          }
        }
        if (c.intent === 'unsubscribe' || c.intent === 'complaint') {
          await applyStageEvent(tx, {
            leadId: reply.leadId,
            event: 'unsubscribed',
            actor: 'llm',
            reason: c.intent,
          });
        } else if (c.intent === 'not_interested') {
          await applyStageEvent(tx, {
            leadId: reply.leadId,
            event: 'not_interested',
            actor: 'llm',
            reason: 'not_interested',
          });
        } else if (c.intent === 'not_now' && c.not_now_until) {
          const tz = reply.timezone ?? FALLBACK_TZ[reply.country] ?? 'UTC';
          await setNextAction(
            tx,
            reply.leadId,
            zonedTimeToUtc(c.not_now_until, NOT_NOW_LOCAL_MINUTES, tz),
          );
        }
        if (c.wants_whatsapp) {
          // Consent is recorded by a person in the Inbox, never here.
          await recordActivity(tx, {
            leadId: reply.leadId,
            actor: 'llm',
            type: ACTIVITY_TYPES.whatsappRequested,
            payload: { messageId },
          });
        }
      });
    }

    await deps.enqueue(
      'score',
      'lead',
      { leadId: reply.leadId, trigger: 'reply', messageId },
      { jobId: `score.reply.${messageId}${attempt}` },
    );

    if (c.suggested_reply && !NO_DRAFT_INTENTS.has(c.intent)) {
      let body = c.suggested_reply.body;
      if (c.wants_meeting_link && deps.config.meetingLinkUrl) {
        body += `\n\n${meetingLinkLine(deps.config.meetingLinkUrl)}`;
      }
      if (
        reply.country === 'IN' &&
        !c.wants_whatsapp &&
        (c.sentiment === 'positive' || POSITIVE_INTENTS.has(c.intent))
      ) {
        body += `\n\n${WHATSAPP_OFFER_LINE}`;
      }
      await deps.enqueue(
        'draft',
        'create',
        {
          leadId: reply.leadId,
          kind: 'reply',
          ...(reply.contactId ? { contactId: reply.contactId } : {}),
          inReplyToMessageId: messageId,
          suggested: { subject: c.suggested_reply.subject, body },
        },
        { jobId: `draft.reply.${messageId}${attempt}` },
      );
    }
  };
}
