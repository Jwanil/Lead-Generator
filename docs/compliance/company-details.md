# Company details (DRAFT placeholders)

> **DRAFT.** Fill in before the first email can be drafted (Phase 4 footers). Counsel to confirm that these satisfy the footer and notice requirements in each country.

| Item | Value | Used for | `.env.local` key |
| --- | --- | --- | --- |
| Company legal name | [to fill] | Email footer, privacy notice | `COMPANY_LEGAL_NAME` |
| Postal address for footers | [to fill: a physical postal address] | Email footer (our current understanding is that CAN-SPAM needs one in every email; to confirm with counsel) | `COMPANY_POSTAL_ADDRESS` |
| India grievance officer name | [to fill] | Privacy notice, India footer | not an env key; see notice |
| Grievance contact email (India) | [to fill] | Privacy notice, India footer | `GRIEVANCE_CONTACT_EMAIL` |
| Privacy notice URL | [to fill after the page is live] | Footer link; also `country_policy.privacy_notice_url` | `PRIVACY_NOTICE_URL` |
| Sending domain / subdomain | [to fill, for example mail.example.com] | SPF, DKIM, DMARC; `unsubscribe@` mailbox for List-Unsubscribe | not yet read by code |
| Unsubscribe mailbox | [to fill, unsubscribe@sending-domain] | Opt-out by reply or `mailto:` | not yet read by code |

The four env keys are listed, commented out, in `.env.example`; nothing reads them until Phase 4. Put the values in the repo-root `.env.local`.

Sending domain notes (ARCHITECTURE §9): use a dedicated sending subdomain with SPF, DKIM and DMARC, and keep the spam complaint rate under 0.1%. Separate mailboxes per primary market (India, US).
