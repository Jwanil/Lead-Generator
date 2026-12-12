# Legal review checklist (DRAFT)

> **DRAFT. Not legal advice and not settled conclusions.** Use this to brief counsel in India and the US before launch (PLAN Launch checklist). Statements marked "our current understanding" come from ARCHITECTURE §9 and are to be confirmed with counsel. Sources: RESOURCES §12.

## Facts to give counsel

- We are [COMPANY LEGAL NAME], a web and software agency. [Where incorporated / operating from: _to fill_.]
- The tool is local-only, used by our own staff. It finds businesses with Google Places API (New), reads each business's public website, and drafts B2B emails that a person approves before sending.
- Data held per lead: business name, published business email (with source URL), website audit findings, our messages and replies. Place ID is the stable key. Unconverted leads are deleted after 12 months.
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

## country_policy rows to sign off

Seeded rows for **IN** and **US** (`pnpm db:seed`) have `email_allowed = false` and `reviewed_by`/`reviewed_at` NULL. A country with no reviewed row cannot receive email. Counsel confirms, per country: whether email is allowed, `requires_consent`, `allow_sole_traders`, `phone_outreach`, footer template, sending days and window, daily cap, and the `privacy_notice_url`.

| Country | email_allowed | requires_consent | allow_sole_traders | phone_outreach | Send days / window | Daily cap | Signed off by / date |
| --- | --- | --- | --- | --- | --- | --- | --- |
| IN | false (seed) | false (seed) | false (seed) | manual_only (seed) | Mon-Sat, 10:00-18:00 | 30 | _to fill_ |
| US | false (seed) | false (seed) | false (seed) | none (seed) | Mon-Fri, 09:00-17:00 | 30 | _to fill_ |

Seed values are starting points for counsel, not approved positions.

## Sign-off step (no admin UI yet)

Only after written sign-off from counsel for that country, and after the privacy notice is live, a staff member runs the following. First find the reviewer's id (the `reviewed_by` column references `app_user.id`):

```bash
psql "$DATABASE_URL" -c "SELECT id, email, role FROM app_user;"
```

Then, per country (example for IN; change the country code, the URL and the id):

```sql
UPDATE country_policy
SET email_allowed = true,
    privacy_notice_url = 'https://example.com/privacy',   -- the live notice URL
    reviewed_by = '<reviewer app_user.id>',
    reviewed_at = now()
WHERE country = 'IN';
```

Run it as `psql "$DATABASE_URL" -c "<the statement>"` or with `-f file.sql`. Also set `requires_consent`, `allow_sole_traders` and the other columns to whatever counsel approved. Verify with:

```bash
psql "$DATABASE_URL" -c "SELECT country, email_allowed, privacy_notice_url, reviewed_by, reviewed_at FROM country_policy ORDER BY country;"
```

To revoke, set `email_allowed = false` (and clear `reviewed_at` if counsel withdraws approval). Take a backup first (`pnpm backup`).

## Launch checklist link

PLAN Launch checklist item: "Legal review done: India (DPDP Act and Rules, TRAI), US (CAN-SPAM, TCPA, CCPA), Maps Platform terms, and the country table." Tick it only when all of the above are answered in writing.
