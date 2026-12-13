/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 6 implements these */
// Task 2 stub. Task 6 replaces the bodies, not the signatures.
import type {
  CompanyDetails,
  ComposedEmail,
  CountryPolicyView,
  SendContext,
} from '@leadgen/core/compliance';
import type { DbOrTx } from './activity';

export async function loadPolicy(db: DbOrTx, country: string): Promise<CountryPolicyView | null> {
  throw new Error('not implemented: loadPolicy');
}

export async function loadSendContext(
  db: DbOrTx,
  a: {
    stage: 'draft' | 'send';
    leadId: string;
    contactId: string;
    draftId: string | null;
    now: Date;
    companyDetails: CompanyDetails;
    composed: ComposedEmail | null;
  },
): Promise<SendContext> {
  throw new Error('not implemented: loadSendContext');
}

/** Reads COMPANY_LEGAL_NAME, COMPANY_POSTAL_ADDRESS, GRIEVANCE_CONTACT_EMAIL, PRIVACY_NOTICE_URL. */
export function companyDetailsFromEnv(env: NodeJS.ProcessEnv): CompanyDetails {
  throw new Error('not implemented: companyDetailsFromEnv');
}
