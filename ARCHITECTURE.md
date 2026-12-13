# ARCHITECTURE.md: Lead Generator

> **Deployment decision: local only.** The whole tool runs on one of our own computers. Nothing is hosted in the cloud and nothing listens on the internet. It still calls outside APIs (Google, Brave, Claude, the mailbox), but all data lives on our machine. Leads and dashboards are shared by exporting files (§10.1).

A system that finds local and online businesses that would benefit from our services (websites, agentic workflows, workflow automation, AI-assisted work, custom product/service software), contacts them professionally with a human in the loop, tracks every lead and conversation, and scores how likely each lead is to become a client.

---

## 1. Goals and non-goals

**Goals**
- Discover prospects from Google Maps Platform (Places API (New)) and a web search provider, by industry and geography.
- Audit each prospect's public web presence to detect concrete needs (no website, slow/insecure site, no online booking, manual forms, no chat, etc.).
- Draft personalised, honest outreach with AI, and send only after a human approves it.
- Ingest replies, classify them, and update the lead's stage and score automatically.
- One dashboard for pipeline, lead detail, outreach queue, inbox, analytics and compliance.
- Grade every lead (A to F) and give a 0 to 100 conversion likelihood with a plain-language explanation.

**Non-goals**
- Scraping Google Search or Google Maps HTML. We use official APIs only.
- Fully automatic sending without approval. Every first touch is approved by a person.
- Buying or importing third-party email lists.
- SMS, robocalls or cold WhatsApp (TRAI rules in India, TCPA in the US and WhatsApp policy make these high risk). Phone numbers are shown for manual calls only.
- Languages other than English in v1 (see §1.1).

### 1.1 Markets and language

| Tier | Countries | Status in v1 |
|---|---|---|
| Primary | **India**, **United States** | Fully supported: discovery, audits, outreach, scoring tuned for each |
| Secondary | UK, Canada, Australia, Singapore, UAE, and others where English is a common business language | Supported through the per-country policy table (§9); outreach only where the table allows email |
| Restricted | Countries whose law needs prior consent for B2B email (e.g. Germany, Austria) | Discovery and audit only; no cold email |

- **All outreach is in English in v1**, in every country. Drafts, follow-ups, suggested replies and email footers are English.
- The system is **translation-ready** so auto-translate can be switched on later without schema or UI rewrites (see §12).
- Every campaign has a `country`; every company stores `country`, `timezone`, `currency` and a detected `site_language`.

---

## 2. Stack choices

| Concern | Choice | Why |
|---|---|---|
| Language | TypeScript everywhere (Node 22 LTS) | One language for UI, API and workers |
| Monorepo | pnpm workspaces + Turborepo | Shared types between web app and workers |
| Web app / dashboard | Next.js (App Router) + React + Tailwind + shadcn/ui | Fast to build, server actions, good table/chart ecosystem |
| Charts / tables | TanStack Table, Recharts | Sortable/filterable pipeline views |
| API layer | Next.js route handlers + tRPC | End-to-end types |
| Database | PostgreSQL 16 | Relational data, JSONB for raw signals, `pg_trgm` for dedupe |
| ORM / migrations | Drizzle ORM | Typed SQL, simple migrations |
| Job queue | BullMQ on Redis (local container) | Retries, rate limiting, scheduled jobs, per-queue concurrency |
| Site auditing | Playwright (headless Chromium) + Lighthouse CI node API | Real page rendering, performance/SEO/accessibility scores |
| LLM | Behind an `LlmProvider` interface with two adapters: **Claude Code CLI** in headless mode (`claude -p`, signed in with our own Claude plan) for the pilot, and the **Claude API** (`claude-sonnet-5-5` for drafting and analysis, `claude-haiku-5-5` for high-volume classification) for production. See §11.1 | Need detection, email drafting, reply classification with structured (JSON) output; pilot costs nothing beyond the existing plan |
| Outbound email | Google Workspace Gmail API from a dedicated sending domain (default), or a Zoho Mail mailbox over SMTP for a low-budget pilot. Not Amazon SES, Postmark or Resend: their terms only allow mail to people who opted in | Real mailbox, threading, replies land naturally |
| Inbound email | Polling every 3 to 5 minutes: Gmail API `history.list` (Workspace) or IMAP (Zoho). No push webhooks, because a local machine has no public address | Replies picked up within minutes, no inbound ports |
| Auth | Dashboard bound to `127.0.0.1` only; a local admin password (Auth.js credentials) protects it on shared computers | Nothing reachable from outside the machine |
| Secrets | `.env.local` file outside the repo, readable only by our user account (or the OS keychain) | No keys in repo, no cloud secret store needed |
| Hosting | **Local only.** Docker Compose on our own computer runs Postgres, Redis, the dashboard and the workers; `pnpm start` brings it all up. Screenshots and exports are stored in local folders (`./data/screenshots`, `./data/exports`). Works on macOS, Windows (WSL2) and Linux | ₹0 hosting, data never leaves our machine except through API calls and files we choose to export |
| i18n | `next-intl` for UI strings; locale-aware formatting for INR/USD, dates and phone numbers (`libphonenumber-js`) | English-only now, translation later without rewrites |
| Observability | Structured logs (pino) to local files + Bull Board for queues + a "System health" page in the dashboard | Trace a lead through every job without a cloud service |
| Testing | Vitest (unit), Playwright Test (e2e), MSW for API mocks | Deterministic tests, no live API calls in CI |
| Export | Papa Parse (CSV), ExcelJS (.xlsx), Playwright `page.pdf()` (PDF), a single-file HTML report builder, optional Google Sheets API | Share leads and dashboards from a local-only tool (§10.1) |
| Backups | Nightly `pg_dump` to an encrypted folder or external drive, kept 30 days; restore script tested monthly | A laptop is a single point of failure |

---

## 3. Data sources and how we use them lawfully

### 3.1 Google Places API (New): primary discovery
- **Text Search** (`places:searchText`) with queries like `"dentist in Austin, TX"` and **Nearby Search** with `includedTypes` for a lat/lng grid.
- **Place Details** with a tight **field mask** (only fields we need: `id, displayName, formattedAddress, nationalPhoneNumber, websiteUri, rating, userRatingCount, businessStatus, types, regularOpeningHours, googleMapsUri`). Field masks control cost.
- **Terms we design around** (Google Maps Platform Terms and Places policies):
  - The **place ID** may be stored indefinitely. It is our stable key.
  - Other Places content may not be cached or stored beyond what the terms allow (lat/lng up to 30 days). We do **not** build a permanent copy of Google's data. We store the place ID and re-fetch details when a person views or acts on a lead, with a short TTL cache.
  - Attribution ("Google Maps") is shown wherever Places content is displayed.
  - Data we collect ourselves (from the business's own public website, from our audits, from their replies) is ours and can be stored normally.
- Budget guard: daily and monthly request caps per API in config; jobs stop when the cap is hit.

> Legal review item: confirm with counsel that our use (internal prospecting, re-fetch on view, place ID as key) fits the current Maps Platform Service Specific Terms before launch.

### 3.2 Web search: secondary discovery and enrichment
- Google's **Custom Search JSON API is closed to new customers and shuts down on 1 January 2027**, so we do not build on it.
- We define a `SearchProvider` interface with adapters:
  - **Brave Search API** (default): independent index, commercial terms allow this use.
  - **Gemini API with Grounding with Google Search** (optional): for questions like "does this business take online bookings?" Must follow its display and storage rules.
- Never scrape google.com result pages; that breaches Google's Terms of Service.
- India-specific directories (JustDial, IndiaMART, Sulekha) forbid scraping in their terms; they are for manual research only. Registry checks (MCA company data, GST status through a licensed GSP) can be added later to confirm a business is real and active. The full list of sources and their cautions is in `RESOURCES.md`.

### 3.3 The prospect's own website
- Fetched by our crawler with a clear user agent (`LeadGenAuditBot/1.0 (+https://ourdomain/bot)`), respecting `robots.txt`, max 1 request/second per domain, max ~10 pages per site.
- Extract: business email shown publicly (contact page, footer, `mailto:`), contact form URL, social links, tech stack hints, booking/chat widgets, last-updated signals.
- Role addresses (`info@`, `contact@`, `hello@`) preferred over personal ones. No guessing of personal email patterns.

---

## 4. System overview

```
                         ┌──────────────────────────────┐
                         │   Dashboard (Next.js)        │
                         │  pipeline · leads · inbox ·  │
                         │  approvals · analytics ·     │
                         │  campaigns · compliance      │
                         └──────────────┬───────────────┘
                                        │ tRPC
                         ┌──────────────▼───────────────┐
                         │   API / domain services      │
                         └──┬────────┬────────┬─────────┘
                            │        │        │
                  ┌─────────▼──┐ ┌───▼────┐ ┌─▼──────────┐
                  │ PostgreSQL │ │ Redis  │ │ Object     │
                  │ (system of │ │ BullMQ │ │ storage    │
                  │  record)   │ │ queues │ │ (screens,  │
                  └─────────▲──┘ └───┬────┘ │ reports)   │
                            │        │      └────────────┘
     ┌──────────────────────┴────────▼───────────────────────────────┐
     │                         Workers                               │
     │ discover → dedupe → enrich → audit → analyze-needs → score →  │
     │ draft → [HUMAN APPROVAL] → send → ingest-reply → classify →   │
     │ rescore → follow-up scheduler                                 │
     └──┬─────────────┬─────────────┬───────────────┬────────────────┘
        │             │             │               │
  Places API     Search API    Prospect sites   Claude API   Gmail API / IMAP+SMTP
```

---

## 5. Pipeline stages (worker queues)

Each stage is an idempotent BullMQ job keyed by `lead_id` (or `place_id` before a lead exists). Every job writes an `activity` row.

1. **discover**: input is a `Campaign` (industry keywords, place types, locations, radius). Runs Text/Nearby Search over a geo grid, emits `place_id`s. Paginates within quota.
2. **dedupe**: match on `place_id`, normalised domain, normalised phone, and fuzzy name+address (`pg_trgm` similarity > 0.85). Creates or updates `Company`.
3. **enrich**: Place Details (field-masked) + website discovery (if `websiteUri` missing, query `SearchProvider` for the business name + city to find a site or social page).
4. **audit**: if a website exists, Playwright loads it: Lighthouse scores, HTTPS, mobile viewport, broken links, copyright year, CMS/tech detection (Wappalyzer-style fingerprints), forms, booking/chat/e-commerce widgets, contact emails. Screenshot saved to `./data/screenshots`.
5. **analyze-needs**: Claude reads the structured audit + business category + reviews summary (fetched live, not stored) and returns typed `NeedSignal`s with evidence and confidence (see §7).
6. **score**: computes Fit, Engagement and Conversion Likelihood (see §8). Pure function, re-runnable.
7. **draft**: Claude writes a short, specific email referencing 1 or 2 real findings, offering one relevant service, with our identity, physical address and unsubscribe line. Output is a `Draft` in `pending_approval`.
8. **approve** (human): reviewer edits/approves/rejects in the Approvals queue. Rejection reasons feed prompt improvements.
9. **send**: rate-limited sender (see §9). Checks suppression list, sending window, daily caps, then sends and stores `Message` with provider message ID and thread ID.
10. **ingest-reply**: the mailbox poller (every 3 to 5 minutes) fetches new messages, matched to lead by thread ID / `In-Reply-To` header. Bounces and auto-replies detected.
11. **classify-reply**: Claude labels intent and sentiment, extracts budget/timeline/decision-maker/objections, suggests next action and a reply draft (also needs approval).
12. **rescore + advance stage**: updates scores and stage; unsubscribe intent immediately suppresses the contact.
13. **follow-up scheduler**: at most 2 follow-ups, 4 and 10 business days after the first touch, only if no reply, each requiring approval (approval can be batch).

---

## 6. Data model (core tables)

```
campaign(id, name, country char(2), industries[], place_types[], locations jsonb,
         radius_m, services_focus[], status, daily_send_cap, created_by, created_at)

company(id, place_id UNIQUE NULL, name, domain, phone_e164, address_text,
        name_source, phone_source, address_source enum(website, manual, places),
        category, country char(2), region, timezone, currency char(3),
        site_language NULL, website_url, has_website bool,
        source enum(places, search, manual), first_seen_at, last_refreshed_at)
        -- fields with source 'places' are refreshed, never exported, not treated as permanent

contact(id, company_id, email, email_source_url, role_address bool,
        name NULL, title NULL, consent_basis enum(legitimate_interest, consent),
        status enum(active, bounced, unsubscribed, do_not_contact))

lead(id, company_id, campaign_id, stage enum(new, qualified, approved_to_contact,
     contacted, replied, meeting_booked, proposal_sent, won, lost, disqualified),
     owner_user_id, fit_score int, engagement_score int, conversion_score int,
     grade char(1), score_explanation jsonb, next_action_at, created_at, updated_at)

audit(id, company_id, run_at, url, lighthouse jsonb, https bool, mobile_ok bool,
      tech jsonb, widgets jsonb, emails_found[], screenshot_key, raw jsonb)

need_signal(id, lead_id, service enum(website, website_redesign, automation,
            agentic_workflow, ai_assistant, custom_software, ecommerce, booking,
            seo_local), evidence text, confidence real, source enum(rule, llm))

draft(id, lead_id, kind enum(first_touch, follow_up, reply), language default 'en',
      source_draft_id NULL,            -- set when a draft is a translation (later)
      subject, body, model, prompt_version,
      status enum(pending_approval, approved, rejected, sent),
      reviewer_user_id, review_note, created_at, approved_at)

message(id, lead_id, contact_id, direction enum(out, in), provider_msg_id,
        thread_id, subject, body_text, language, detected_language NULL,
        translation_en NULL,           -- filled only when translation is enabled
        sent_at, received_at, classification jsonb NULL)

country_policy(country char(2) PK, tier enum(primary, secondary, restricted),
               email_allowed bool, requires_consent bool, allow_sole_traders bool,
               phone_outreach enum(none, manual_only), footer_template_key,
               privacy_notice_url, legal_basis_note, send_days int[],
               send_window_local, daily_cap, reviewed_by, reviewed_at)

suppression(id, email NULL, domain NULL, reason enum(unsubscribed, bounced,
            complaint, manual, legal_request), created_at)   -- never deleted

activity(id, lead_id, actor enum(system, user, llm), type, payload jsonb, at)

score_event(id, lead_id, fit, engagement, conversion, grade, reasons jsonb, at)

api_usage(id, provider, endpoint, units, cost_usd, at)

export_log(id, user_id, format enum(csv, xlsx, pdf, html, json, crm_preset, gsheets),
           page, filters jsonb, columns[], row_count, file_name, encrypted bool, at)

user(id, email, role enum(admin, reviewer, sales, viewer))
```

---

## 7. Need detection

Two layers, merged into `need_signal` rows:

**Deterministic rules (fast, explainable)**

| Signal | Service suggested |
|---|---|
| No `websiteUri` and no site found | Website |
| Only a Facebook/Instagram page as "website" | Website |
| Lighthouse performance < 50 or mobile not responsive | Website redesign |
| No HTTPS or expired certificate | Website redesign |
| Copyright year ≥ 3 years old, old CMS/jQuery-only | Website redesign |
| Appointment-based category (clinic, salon, trades) with no booking widget | Booking / automation |
| Contact only via phone or PDF forms | Workflow automation |
| High review volume mentioning "slow response", "couldn't reach" | AI assistant / automation |
| E-commerce category with no online store | E-commerce / custom software |
| Many locations or large review count + manual processes visible | Agentic workflow / custom software |
| India: only contact is a WhatsApp number or a directory listing (JustDial/IndiaMART link as "website") | Website + WhatsApp automation |
| India: orders or enquiries taken by phone/WhatsApp with no catalogue or payment link (UPI/Razorpay) | E-commerce / workflow automation |
| US: no online quote or scheduling in home-services categories (HVAC, plumbing, roofing) | Booking / automation / AI assistant |

**LLM analysis (Claude, structured JSON output)**
Input: audit summary, category, opening hours, review snippets (fetched live), rule signals. Output schema:
```json
{
  "needs": [{"service": "automation", "evidence": "...", "confidence": 0.0}],
  "business_size_estimate": "solo|small|medium|large",
  "digital_maturity": 1,
  "best_angle": "one sentence",
  "do_not_contact_reason": null
}
```
The model must cite evidence from the input; claims without evidence are dropped by a validator.

---

## 8. Scoring and grading

Three scores, all 0 to 100, recomputed on every relevant event and stored in `score_event` for history.

**Fit score** (before contact): how much they need us and can pay.
- Need strength: max and sum of need confidences, weighted by service value (custom software > agentic workflow > automation > website).
- Ability to pay: category value, review count as a size proxy, number of locations, price level. Category values and deal-size bands are set **per country** (INR bands for India, USD for the US) in `scoring_config`, because the same category has very different budgets in each market. City tier (India Tier 1/2/3, US metro vs rural) adjusts the band.
- Reachability: public role email found (+), only contact form (neutral), phone only (−).
- Digital maturity sweet spot: very low maturity scores high for websites; medium maturity scores high for automation/AI.
- Penalties: `businessStatus` not operational, franchise of a big chain, already uses a competitor agency badge.

**Engagement score** (after contact): from replies and behaviour.
| Event | Effect |
|---|---|
| Reply intent `interested` / `meeting_request` | +40 / +55 |
| Asks about price, timeline, or scope | +15 each |
| Mentions budget or decision-maker present | +10 |
| `not_now` with a future date | +5, schedule follow-up at that date |
| `objection` (price, already have vendor) | −10, suggest rebuttal |
| `not_interested` | set to 0, stage `lost` |
| `unsubscribe` / complaint | set to 0, suppress forever |
| No reply after full sequence | −15 |
| Hard bounce | contact `bounced`, try another public address once |

No open-tracking pixels (privacy, and Apple Mail makes them unreliable); click tracking off by default.

**Conversion likelihood**
- Before reply: `conversion = 0.8 × fit`.
- After a reply: `conversion = 0.35 × fit + 0.65 × engagement`.
- Phase 2: replace weights with a logistic regression trained on our own won/lost outcomes once we have ~200 closed leads; keep rule weights as the fallback and show feature contributions.

**Grade**: A ≥ 80, B 65 to 79, C 50 to 64, D 35 to 49, F < 35. The dashboard shows the grade with the top 3 reasons ("No website; 230 reviews; asked about pricing").

---

## 9. Outreach and compliance controls

Built into the send path so they cannot be skipped:

- **Human approval** of every first-touch, follow-up and reply draft. The sender refuses a draft without `approved_at` and `reviewer_user_id`.
- **Per-country policy table** (`country_policy`): the compliance gate reads it on every draft and send. A country with no reviewed row cannot receive email. Footers, privacy notice link, sending days and hours, and caps come from it.

**India (primary)**
- **DPDP Act 2023 + DPDP Rules 2025**: the Rules were notified on 14 November 2025 and most duties (notice, security safeguards, retention and erasure, data-principal rights, breach reporting) apply from about **14 May 2027**. We build to them now.
- The Act does not cover personal data that the person themselves made publicly available, and it has no general "legitimate interest" basis. So in India we email **only addresses the business published on its own website or listing**, prefer role addresses (`info@`, `sales@`), record the source URL as evidence, and never collect personal data from anywhere else.
- Every India email carries a short notice: who we are, why we wrote, what data we hold (business name, public email, website findings), how to opt out or ask for deletion, and a grievance contact (DPDP requires a published contact for data questions).
- Erasure requests are completed within the Compliance page and confirmed by email; unconverted Indian leads are deleted after 12 months like everywhere else.
- **Phone (TRAI TCCCPR, amended 2025)**: commercial calls from ordinary 10-digit mobile numbers are banned for telemarketing, and the position on B2B calls is still in court. v1 shows phone numbers for **human, one-to-one follow-up only after an email reply**, never cold calling campaigns, auto-dialling or SMS.
- **WhatsApp**: very common in India, but business-initiated messages need prior opt-in. We offer "continue on WhatsApp?" only after a lead replies and agrees, and store that consent.

**United States (primary)**
- **CAN-SPAM**: accurate From/Reply-To, non-deceptive subject, our physical postal address in every email, clear opt-out, opt-outs honoured immediately (law allows 10 business days; we do it at once), no sale of addresses.
- **TCPA / Do Not Call**: no auto-dialled or pre-recorded calls and no texts without consent; human calls only, after an email reply.
- **CCPA/CPRA and other state privacy laws**: business-contact data is covered in California, so the privacy notice and access/deletion flow apply to US leads too.

**Secondary countries (English-only outreach)**
- **UK GDPR + PECR**: email to corporate addresses under legitimate interest with opt-out; sole traders and partnerships count as individuals and need consent, so `allow_sole_traders = false`.
- **EU GDPR + ePrivacy**: legitimate interest with LIA where national law allows; countries that need prior consent even for B2B (e.g. Germany, Austria) are `restricted`: no email.
- **Canada CASL**: only conspicuously published business addresses with no "no unsolicited email" statement, message relevant to their business role.
- **Australia Spam Act, Singapore PDPA + Spam Control Act, UAE PDPL**: rows added only after review; until then, discovery only.
- Data subject requests (access, deletion) are handled from the Compliance page for every country.
- **Unsubscribe without a public server**: because the tool is local, there is no web link to click. Every email has a `List-Unsubscribe: <mailto:unsubscribe@our-sending-domain?subject=unsubscribe>` header (mail apps show it as an "Unsubscribe" button) and a footer line: "Reply 'unsubscribe' and we will not contact you again." The mailbox poller treats any message to that address, or any reply the classifier marks as an opt-out, as an unsubscribe and suppresses it at once. Both methods satisfy CAN-SPAM, DPDP and GDPR opt-out rules.
- **Mailbox provider rules (Gmail/Yahoo sender requirements)**: SPF, DKIM, DMARC on a dedicated sending subdomain; spam complaint rate kept under 0.1% (hard stop at 0.3%). One-click HTTPS unsubscribe (`List-Unsubscribe-Post`) is required only for bulk senders (5,000+ emails a day to Gmail); we stay far below that. If volume ever grows that large, a tiny hosted unsubscribe endpoint becomes the one exception to local-only.
- **Privacy notice**: hosted as a plain page on our existing company website, not by this tool.
- **Rate limits**: per mailbox ≤ 30 new contacts/day during warm-up, rising to ≤ 100; 1 email per domain per day; sends spread over the **recipient's** local business hours with jitter (India: Monday to Saturday, 10:00 to 18:00 IST; US: Monday to Friday, 09:00 to 17:00 in the business's own time zone, which covers 4+ zones); national holidays skipped per country; global kill switch. Separate mailboxes per primary market keep one market's reputation from affecting the other.
- **Suppression list** checked at draft time and again at send time; unsubscribes, bounces, complaints and manual blocks are permanent.
- **API ToS**: official APIs only, field masks, caching limits, quotas, attribution; crawler honours `robots.txt`.
- **Audit trail**: every send records who approved it, the draft version and the model/prompt version.

---

## 10. Dashboard (single pane)

- **Overview**: leads by stage (funnel), by grade, by campaign; replies today; meetings booked; API spend vs budget; deliverability health (bounce, complaint rates).
- **Leads table**: filter by country, grade, stage, service need, city, campaign; bulk actions (qualify, disqualify, queue drafts).
- **Lead detail**: company card (live Places data with attribution), audit screenshot and findings, need signals with evidence, score history chart with reasons, full conversation thread, activity timeline, notes, next action.
- **Approvals queue**: draft side-by-side with the evidence it cites; edit, approve, reject with reason; batch approve follow-ups.
- **Inbox**: replies with AI classification and suggested response.
- **Campaigns**: create search targets, schedule discovery, see yield.
- **Compliance**: suppression list, data requests (access, erasure, grievance), per-country policy table with review dates, sending limits, kill switch.
- **Overview by market**: switch between All, India, US and other countries; amounts in INR or USD.
- **Settings**: API keys status, budgets, users and roles, email signature and postal address.

- **Export / Share** button on the Overview, Leads table, Lead detail and Campaign pages (§10.1).

Real-time updates via server-sent events from a Postgres `LISTEN/NOTIFY` channel.

### 10.1 Export and sharing

The tool is local, so sharing works by producing a file. Every export uses the **current filters and sort** of the page it starts from, and lets the user pick columns.

| Format | What it contains | Best for |
|---|---|---|
| **CSV** | One row per lead: grade, conversion score, top reasons, stage, needs, suggested service, website, public email, Google Maps link, campaign, country, city, last contact, next action. UTF-8 with BOM so Excel shows ₹ and Indian names correctly | Importing into Excel, Google Sheets, HubSpot, Zoho CRM |
| **Excel (.xlsx)** | Sheets: Summary (counts by grade, stage, country), Leads (filters on, header frozen, grade colour-coded), Needs (one row per need with evidence), Activity (contacts and replies) | Sending to a partner or manager who lives in Excel |
| **PDF report** | Dashboard snapshot: funnel, grade split, India vs US, top 25 leads with reasons, date range and filters used | Quick read on a phone, attaching to WhatsApp or email |
| **Offline HTML dashboard** | One self-contained `.html` file with the charts and a sortable, searchable leads table. Opens in any browser with no internet and no install | Sharing "the dashboard" itself while staying local |
| **CRM import presets** | CSV with column names already mapped for HubSpot, Zoho CRM and Pipedrive | Moving qualified leads into a CRM |
| **JSON** | Full structured export | Backups and moving to another tool |
| **Google Sheets** (optional, off by default) | Pushes the CSV columns to a sheet in our own Google Drive | Live shared list for the team; turn on only if sending data to Google Drive is acceptable |

Rules every export follows:
- **No Google Places content in exports.** Google's terms forbid taking Places data outside the service. Each company field records where it came from (`name_source`, `phone_source`, `address_source`: `website`, `manual` or `places`). Exports include a field only when it came from the business's own website or was entered/confirmed by our team. Otherwise the cell is left blank and the row's **Google Maps link** (built from the place ID, which we may store) lets the reader open the business on Google Maps. Ratings, review counts, reviews and opening hours are never exported. A "Confirm details" action on the lead page lets a team member check and save the details as our own record.
- **Suppressed contacts are left out**: unsubscribed, bounced and do-not-contact emails are removed from every export except the Compliance export.
- **Every export is logged** in `export_log` (who, when, format, filters, columns, row count, file name) for DPDP/GDPR accountability.
- **Optional password protection**: CSV and Excel exports can be wrapped in an AES-encrypted ZIP with a password the user shares separately.
- Files are written to `./data/exports/` and deleted automatically after 30 days; the user can also save anywhere else.
- Exports are internal working files for our team and partners. They are never sold or given to other businesses, and lead lists are never shared with a party that would email them.

---

## 11. Security and privacy

- **Local only**: the dashboard and all services bind to `127.0.0.1`; no ports are opened to the network or internet; no tunnels (ngrok, Cloudflare Tunnel) are used.
- Local admin password on the dashboard; role-based permissions kept in the schema (only `reviewer`/`admin` can approve sends) so more people can be added later.
- The computer must use full-disk encryption (FileVault on macOS, BitLocker on Windows, LUKS on Linux) and a screen lock.
- Secrets in `.env.local` (outside git, user-only permissions) or the OS keychain; Gmail API scopes limited to send + read on the outreach mailbox; Google API key restricted to the Places and PageSpeed APIs.
- Personal data minimised; nightly encrypted backups kept 30 days; exports logged and auto-deleted after 30 days.
- LLM calls send only what the task needs; no data used for model training (API default).
- Prompt-injection defence: website text and email replies are untrusted input; the model returns JSON validated by Zod, and it can never trigger a send on its own.

---

### 11.1 AI provider: Claude Code for the pilot, Claude API later

All AI calls (`analyze-needs`, `draft`, `classify-reply`) go through one interface in `packages/integrations/llm`:

```ts
interface LlmProvider {
  run<T>(task: "analyze_needs" | "draft" | "classify_reply",
         input: unknown, schema: ZodSchema<T>): Promise<T>;
}
```

| Adapter | How it works | When |
|---|---|---|
| `ClaudeCodeCliProvider` | A worker on our own computer runs the Claude Code CLI in headless mode (`claude -p "<prompt>"` with JSON output), signed in with our own Claude plan. Prompts and input are passed in; the JSON reply is validated with Zod exactly like an API reply. | Pilot (`LLM_PROVIDER=claude-code`) |
| `ClaudeApiProvider` | Anthropic SDK with an API key from the Claude Console; Batch API for bulk need analysis; prompt caching. If our plan is Max, Ultra or Team, its included monthly API credits pay for this. | Production (`LLM_PROVIDER=claude-api`) |

Rules for the Claude Code adapter:
- **Internal use only.** It runs on a machine we control, for our own team, under our own plan login. It must never be exposed to outside users or route other people's requests through our plan; Anthropic's terms require API keys for that.
- **Batch, don't stream.** Jobs are queued and processed in small batches (e.g. every 15 minutes, 20 leads at a time) so usage stays within normal plan limits. If the plan's usage limit is hit, jobs wait and retry later; nothing is lost.
- **Tools off.** The CLI is run with no file, shell or web tools allowed; it only reads the prompt and returns JSON. Website text and replies are still untrusted data.
- **Same prompts, same schemas.** Switching adapters changes no prompt, schema or business logic. Each draft and message records which provider and model produced it.

## 12. Language and translation readiness

**v1 is English only.** Outbound drafts are always `language = 'en'`. What v1 still does so translation is a switch-on later:

- **UI**: every string lives in `next-intl` message files (`apps/web/messages/en/<Namespace>.json`), no hard-coded text; numbers, currencies (INR, USD), dates and phone numbers are formatted by locale.
- **Data**: `company.site_language`, `message.language`, `message.detected_language`, `draft.language` and `draft.source_draft_id` exist from the first migration.
- **Inbound**: replies in other languages (e.g. Hindi, Hinglish, Spanish) are still classified by Claude, which reads them natively. The reply is flagged `non_english` in the inbox so a person checks it; our answer stays in English.
- **Prompts**: drafting prompts take a `target_language` parameter fixed to `en` in v1.
- **Footers**: legal footers are templates keyed by country and language, with only `en` filled.

**Later: auto-translate (Phase 8 in `PLAN.md`)**
1. Detect the business's preferred language from its website, Places listing language and reply language.
2. Draft in English (the source of truth), then translate with Claude (default) or a specialist engine (Google Cloud Translation, Sarvam AI or IndicTrans2 for Indian languages, DeepL for European languages).
3. The reviewer sees English and translated versions side by side and approves both; the translated draft links to the English one through `source_draft_id`.
4. Inbound non-English replies get an English translation in `translation_en` for the team, and our reply goes out in the lead's language.
5. Legal footers use reviewed, human-translated templates, never machine translation.
6. Rollout country by country, with reply rate compared against English-only.

---

## 13. Repository layout

```
/apps
  /web            Next.js dashboard + tRPC API
  /worker         BullMQ processors (one file per queue)
/packages
  /db             Drizzle schema, migrations, seed
  /core           domain logic: scoring, rules, compliance checks (pure, tested)
  /integrations   places, search providers, gmail, ses, claude, lighthouse
  /prompts        versioned prompt templates + JSON schemas
  /ui             shared components
/docs             LIA, privacy notice, runbooks
AGENTS.md  PLAN.md  ARCHITECTURE.md  RESOURCES.md
```
