// Mail contracts shared by the mailers and pollers (packages/integrations/src/mail), the send
// and ingest workers, and the copy helpers used by the draft and classify-reply workers.

export interface OutboundEmail {
  mailboxId: string;
  from: string;
  to: string;
  subject: string;
  text: string;
  headers: Record<string, string>;
  inReplyTo?: string;
  references?: string[];
  threadId?: string | null;
}

export interface SendResult {
  providerMsgId: string;
  threadId: string | null;
  rfcMessageId: string;
}

export interface InboundEmail {
  providerMsgId: string;
  threadId: string | null;
  rfcMessageId: string | null;
  inReplyTo: string | null;
  references: string[];
  from: string;
  to: string[];
  subject: string;
  text: string;
  headers: Record<string, string>;
  contentType: string;
  receivedAt: Date;
  deliveryStatus: { action: string; status: string; finalRecipient: string | null } | null;
  feedbackReport: boolean;
}

/** The meeting-link sentence appended to a suggested reply when the sender asked for a time. */
export function meetingLinkLine(url: string): string {
  return `If it helps, you can pick a time here: ${url}`;
}

export const WHATSAPP_OFFER_LINE =
  'If WhatsApp is easier for you, reply with the best number and we can continue there.';
