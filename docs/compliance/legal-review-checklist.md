# Legal review checklist (DRAFT)

> **DRAFT. Not legal advice and not settled conclusions.** Use this to brief counsel in India and the US before launch (PLAN Launch checklist). Statements marked "our current understanding" come from ARCHITECTURE §9 and are to be confirmed with counsel. Sources: RESOURCES §12.

## Facts to give counsel

Square brackets mark facts we still have to confirm, or fill in, before the briefing.

- We are [COMPANY LEGAL NAME], a web and software agency. [Where incorporated / operating from: _to fill_.]
- The tool is local-only, used by our own staff. It drafts B2B emails that a person approves before sending.
- Discovery sources: Google Places API (New) to find businesses by category and area, and a web search API [Brave Search API; Gemini with Google Search grounding is optional, to confirm] to find a business's website when Places has none. We then read each business's own public website. We do not buy lists, scrape Google or scrape directories.
- Data held per lead: business name and category, business phone number and postal address, published business email (with the source URL), website and social links, website audit findings (including a screenshot), our messages and their replies, and opt-outs. [Name, phone and address can come from Google Places: those values are refreshed from Places and not kept as a permanent copy; values taken from the business's own website or entered by staff are stored. To confirm against the Places terms: questions 3 and 4 below.] Place ID is the stable key. [Unconverted leads are deleted after 12 months.]
- Every email has a footer with our identity and postal address, and an unsubscribe by reply or `mailto:` header. No public server; no unsubscribe link.
- Phone numbers are shown only for one-to-one human follow-up after an email reply. No cold-calling campaigns, auto-dialling or SMS.

## Questions: Google Maps Platform terms (both counsel, or a general adviser)

1. Does storing the place ID as our key, re-fetching details when a person views or acts on a lead, and keeping a short-TTL cache fit the current Maps Platform Service Specific Terms?
2. Is using Places data to find prospects for outbound email (internal prospecting) within the terms?
3. What attribution is required wherever Places content is shown, and what is the allowed retention for lat/lng and other fields?
4. May data we collect ourselves from a business's own website be stored normally alongside a place ID?

## Questions: India

DPDP Act 2023 and DPDP Rules 2025. Our current understanding: the Rules were notified 14 November 2025 and most duties (notice, safeguards, retention and erasure, data-principal rights, breach reporting) apply from about 14 May 2027; the Act does not cover personal data that a person made publicly available; there is no general legitimate-interest basis. To confirm:

1. Are the duties and dates above right? What must we do before 14 May 2027, and is anything already required?
2. Does emailing a business address published on the business's own website or listing (preferring role addresses) fall within the public-availability exclusion? What about an address that names an individual (sole proprietor, doctor)?
3. What must the notice in each email and the hosted privacy notice contain? Is the short footer notice in ARCHITECTURE §9 sufficient?
4. Grievance contact: who qualifies, what must be published, and what response times apply?
5. Retention and erasure: is 12-month deletion of unconverted leads acceptable, and how should we handle a suppression record after an opt-out?
6. Do the IT Act and SPDI Rules still apply in the meantime?
7. TRAI TCCCPR (as amended 2025): are B2B calls from ordinary numbers affected, and is our position (phone only for human follow-up after an email reply, never campaigns or SMS) acceptable? Does DND/NCPR checking apply to such calls?
8. WhatsApp: is offering "continue on WhatsApp?" only after a lead replies and agrees, with consent stored, sufficient?

## Questions: United States

1. CAN-SPAM: our current understanding is that every email needs accurate From/Reply-To, a non-deceptive subject, our physical postal address and a clear opt-out honoured promptly. Is reply-to-unsubscribe plus a `mailto:` List-Unsubscribe header acceptable? Is a PO box or registered-agent address acceptable as the postal address?
2. TCPA and Do Not Call: confirm that one-to-one human calls to business numbers after an email reply are acceptable, and what checks (registry scrubbing, state rules) apply.
3. CCPA/CPRA and other state laws: do they apply to business-contact data for us (thresholds), and what must the notice, access and deletion flow include? Which states matter for B2B email?
4. Are there state laws on B2B email or sole proprietors that we should treat differently?

## Questions: later markets (not needed for launch)

UK GDPR + PECR, EU GDPR + ePrivacy, Canada CASL, Australia, Singapore, UAE. See `lia-uk-eu.md`. Counsel to advise before any such row is enabled.

## Phases 1–7 items

Questions added when the send path was built (Phases 1–7). The footer texts below are what the code appends to every email today (`renderFooter` in `packages/core/src/compliance/footers.ts`); they change only after counsel answers.

1. **30-day refresh of places-sourced working fields.** `company.name`, `phone_e164` and `address_text` with source `places` are working copies refreshed from Places within 30 days and never exported; rating, review count, reviews and opening hours live only in a short-TTL cache (default one hour). Is a 30-day refresh cycle for those three fields within the Maps Platform terms, or must they be shorter-lived?
2. **Stored `size_band` bucket.** We store our own derived bucket (`solo`, `small`, `medium`, `large`), worked out partly from signals such as review counts, but never the review count itself. Is a derived bucket like this "Places content" that we may not store?
3. **IN `consent_basis = legitimate_interest` label.** DPDP has no legitimate-interest basis. The `contact.consent_basis` column has only two values, and published business addresses in India carry `legitimate_interest` because it is the only other option. The real control is `email_source_url`: the send gate blocks any India email without the URL where the business published the address. Is that labelling acceptable, or should we add a value such as `publicly_available` before launch?
4. **Per-country footer texts.** Please approve or correct each text. Values in braces are filled from env (`COMPANY_LEGAL_NAME`, `COMPANY_POSTAL_ADDRESS`, `PRIVACY_NOTICE_URL` or the policy row's `privacy_notice_url`, `GRIEVANCE_CONTACT_EMAIL`) and from the contact record. Every email also carries the header `List-Unsubscribe: <mailto:{mailbox unsubscribe address}?subject=unsubscribe>`, with no `List-Unsubscribe-Post`.

   India (`footer_in_en`):

   ```text
   --
   {legalName}, {postalAddress}
   We found {contactEmail} published on {sourceUrl} and wrote because our services may help your business. We hold only your business name, this public email address and what we saw on your website. Privacy notice: {privacyNoticeUrl}
   To ask what data we hold or to have it deleted, reply to this email. Grievance contact: {grievanceEmail}
   Reply 'unsubscribe' and we will not contact you again.
   ```

   United States (`footer_us_en`, also the fallback for any other key):

   ```text
   --
   {legalName}, {postalAddress}
   Privacy notice: {privacyNoticeUrl}
   Reply 'unsubscribe' and we will not contact you again.
   ```

5. **Send windows, holidays and caps.** These are judged in the recipient's local time zone. A lead with an unknown time zone is never emailed. Holidays are skipped: US federal holidays on their observed dates, and the India national days (26 January, 15 August, 2 October), plus festival dates that staff enter. Daily counters reset at midnight in the mailbox market's time zone (India: Asia/Kolkata; US: America/New_York). Sends are limited to one per recipient domain in any rolling 24 hours. Replies to a lead who wrote to us are exempt from the caps, but not from approval, suppression, policy, the window or the kill switch. Are these limits acceptable?

## country_policy rows to sign off

Draft rows for **IN** and **US** (and a GB placeholder) are reference data: `pnpm db:migrate` creates them, and `pnpm start` runs it. They have `email_allowed = false` and `reviewed_by`/`reviewed_at` NULL, and re-running never changes a row that exists, so a reviewed row is never reverted. (`pnpm db:seed` is different: it loads fake demo businesses for development and must not be run on the database you use for real work.) A country with no reviewed row cannot receive email. Counsel confirms, per country: whether email is allowed, `requires_consent`, `allow_sole_traders`, `phone_outreach`, footer template, sending days and window, daily cap, and the `privacy_notice_url`.

| Country | email_allowed | requires_consent | allow_sole_traders | phone_outreach | Send days / window | Daily cap | Signed off by / date |
| --- | --- | --- | --- | --- | --- | --- | --- |
| IN | false (draft) | false (draft) | false (draft) | manual_only (draft) | Mon-Sat, 10:00-18:00 | 30 | _to fill_ |
| US | false (draft) | false (draft) | false (draft) | none (draft) | Mon-Fri, 09:00-17:00 | 30 | _to fill_ |

Draft values are starting points for counsel, not approved positions.

## Sign-off step (no admin UI yet)

Only after written sign-off from counsel for that country, and after the privacy notice is live, a staff member runs the following against the running database. With `pnpm start` (Docker), run them from the repo root:

```bash
docker compose exec -T postgres psql -U leadgen leadgen -c "SELECT id, email, role FROM app_user;"
```

With `psql` installed on the host you can use the URL instead (change 5432 if you set `POSTGRES_PORT`): `psql postgres://leadgen:leadgen@127.0.0.1:5432/leadgen -c "..."`.

The query above finds the reviewer's id (the `reviewed_by` column references `app_user.id`; the admin user for `ADMIN_EMAIL` is created by `pnpm db:migrate`). A user named in `reviewed_by` cannot be deleted, so the sign-off keeps its reviewer. Take a backup first (`pnpm backup`). Then, per country (example for IN; change the country code, the URL and the id), save this as `signoff.sql`:

```sql
UPDATE country_policy
SET email_allowed = true,
    privacy_notice_url = 'https://example.com/privacy',   -- the live notice URL
    reviewed_by = '<reviewer app_user.id>',
    reviewed_at = now()
WHERE country = 'IN';
```

and run it with `docker compose exec -T postgres psql -U leadgen leadgen -v ON_ERROR_STOP=1 < signoff.sql`. Also set `requires_consent`, `allow_sole_traders` and the other columns to whatever counsel approved. Verify with:

```bash
docker compose exec -T postgres psql -U leadgen leadgen -c "SELECT country, email_allowed, privacy_notice_url, reviewed_by, reviewed_at FROM country_policy ORDER BY country;"
```

To revoke, set `email_allowed = false` (and clear `reviewed_at` if counsel withdraws approval). Take a backup first (`pnpm backup`).

## Launch checklist link

PLAN Launch checklist item: "Legal review done: India (DPDP Act and Rules, TRAI), US (CAN-SPAM, TCPA, CCPA), Maps Platform terms, and the country table." Tick it only when all of the above are answered in writing.
