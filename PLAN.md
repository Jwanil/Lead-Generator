# PLAN.md: Lead Generator

Delivery plan for the lead generator described in `ARCHITECTURE.md`. Work is split into phases that each end in something usable. Estimates assume one or two developers. Tools and services for each phase are listed in `RESOURCES.md`.

**Deployment:** local only. Everything runs on one of our computers with Docker Compose; leads and dashboards are shared through exports (CSV, Excel, PDF, offline HTML).

**Markets:** India and the United States are primary from day one. Other countries are added one at a time through the country policy table. **All outreach is in English** in every country until Phase 8 adds auto-translate.

---

## Phase 0: Foundations (week 1)

- [ ] Create monorepo (pnpm + Turborepo), `apps/web`, `apps/worker`, `packages/{db,core,integrations,prompts,ui}`.
- [ ] Docker Compose for the whole stack (Postgres 16, Redis, dashboard, workers), all bound to `127.0.0.1`; one command (`pnpm start`) to bring it up and `pnpm stop` to shut it down.
- [ ] Drizzle schema for all core tables; first migration; seed script with fake companies.
- [ ] Local admin password on the dashboard (Auth.js credentials); roles `admin`, `reviewer`, `sales`, `viewer` kept in the schema for later.
- [ ] CI: typecheck, lint (ESLint + Prettier), Vitest, build. No live API calls in CI (MSW mocks).
- [ ] pino logs to local files, Bull Board for queues, "System health" page (API quotas used, queue backlog, mailbox status, last backup).
- [ ] Nightly encrypted `pg_dump` backup to a chosen folder or external drive, 30-day retention, restore script.
- [ ] Google Cloud project with Places API (New) enabled, API key restricted to Places and PageSpeed APIs; hard daily quota caps so usage stays inside the free monthly limits; budget alert.
- [ ] Compliance groundwork: privacy notice page, per-country email policy table (reviewed rows for **IN** and **US** first), company postal address for footers, grievance contact for India (DPDP), Legitimate Interest Assessment for UK/EU later. Book a short legal review with counsel in India and the US covering Maps Platform terms, DPDP, CAN-SPAM, TRAI and TCPA.
- [ ] i18n scaffolding: `next-intl` with `messages/en.json` only; locale-aware INR/USD, date and phone formatting; language columns in the first migration.

**Done when:** a staff member can sign in and see an empty dashboard; CI is green.

## Phase 1: Discovery and enrichment (weeks 2 to 3)

- [ ] `integrations/places`: Text Search, Nearby Search, Place Details with field masks; quota + cost tracking in `api_usage`; daily caps.
- [ ] Campaign builder UI: industries, place types, cities or map radius, services focus.
- [ ] `discover` worker with geo-grid tiling and pagination.
- [ ] `dedupe` worker (place ID, domain, phone, fuzzy name+address).
- [ ] `SearchProvider` interface + Brave Search adapter (find missing websites/social pages). Gemini grounding adapter behind a flag.
- [ ] Places data handling: store place ID permanently, refresh details on view with short TTL cache, Google attribution in UI.
- [ ] Leads table with filters.

- [ ] Starter campaigns for both markets, e.g. India: clinics, coaching institutes, real estate agents, restaurants, manufacturers/exporters in Ahmedabad, Mumbai, Bengaluru, Pune; US: dentists, HVAC, law firms, salons, real estate in a few metros.
- [ ] Country, timezone and currency set on every company; city tier tagging for India.

**Done when:** running "dental clinics in Ahmedabad" and "plumbers in Austin, TX" both produce deduplicated companies in the table, within budget.

## Phase 2: Audit and need detection (weeks 3 to 4)

- [ ] Polite crawler (robots.txt, 1 rps/domain, page cap, identifying user agent).
- [ ] Playwright + Lighthouse audit worker; screenshots to object storage.
- [ ] Tech/widget fingerprinting (CMS, booking, chat, e-commerce, forms).
- [ ] Public email extraction from the business's own site; role address preference; MX check.
- [ ] Deterministic need rules in `packages/core/needs` (table in ARCHITECTURE §7) with unit tests, including India rules (WhatsApp-only, directory-listing-only, no UPI/payment link) and US rules (no online quote or scheduling).
- [ ] Detect site language and store it (no translation yet).
- [ ] `LlmProvider` interface with the Claude Code CLI adapter (pilot) and Claude API adapter (production), chosen by `LLM_PROVIDER`; batch runner that pauses and retries when plan limits are hit.
- [ ] Claude `analyze-needs` prompt (v1) with Zod-validated JSON output and evidence validator.
- [ ] Lead detail page: audit findings, screenshot, need signals with evidence.

**Done when:** each enriched lead shows at least one evidenced need signal or is marked "no clear need".

## Phase 3: Scoring and grading (week 5)

- [ ] `packages/core/scoring`: fit, engagement, conversion, grade as pure functions with fixtures and tests.
- [ ] Per-country scoring config: category values and deal-size bands in INR and USD, city tiers.
- [ ] Explanations: top 3 reasons stored in `score_explanation`.
- [ ] `score_event` history + chart on lead detail.
- [ ] Grade/score filters and sort in the leads table; Overview funnel and grade distribution.
- [ ] Config UI for weights (admin only), versioned.

**Done when:** every lead has a grade and the reasons read sensibly to a salesperson on a sample of 50 leads.

## Phase 4: Outreach with human approval (weeks 6 to 7)

- [ ] Sending domain setup: dedicated subdomain, SPF, DKIM, DMARC (`p=none` → `quarantine`), Google Workspace mailbox(es), warm-up plan.
- [ ] Claude `draft` prompt (v1): short, specific, one finding, one offer, no false claims, our identity, postal address, unsubscribe line.
- [ ] Approvals queue UI: draft beside its evidence, edit, approve, reject with reason, batch approve follow-ups.
- [ ] Compliance gate in `packages/core/compliance`: suppression check, country policy, approval present, daily/domain caps, business-hours window in the recipient's time zone (India Mon to Sat, US Mon to Fri), national holidays. Unit-tested, called at draft time and at send time.
- [ ] Country footers in English: India (DPDP notice + grievance contact), US (CAN-SPAM postal address + opt-out).
- [ ] Separate sending mailboxes for India and US.
- [ ] `send` worker via Gmail API (or Zoho SMTP) with a `mailto:` `List-Unsubscribe` header and a "reply 'unsubscribe'" footer line; the mailbox poller suppresses opt-outs instantly (no public web endpoint needed).
- [ ] Follow-up scheduler (max 2, each approved).
- [ ] Global kill switch and per-campaign pause.

**Done when:** an approved email is sent from the outreach mailbox, an unapproved one cannot be sent, and clicking unsubscribe blocks all future sends to that address (tested end to end).

## Phase 5: Replies, inbox and rescoring (weeks 8 to 9)

- [ ] Mailbox poller every 3 to 5 minutes (Gmail API `history.list` or IMAP); thread matching; bounce, auto-reply and unsubscribe detection.
- [ ] Claude `classify-reply` prompt: intent, sentiment, extracted budget/timeline/decision-maker/objections, suggested next step and reply draft.
- [ ] Engagement scoring + stage transitions; unsubscribe intent in free text → suppression.
- [ ] Inbox view; suggested replies go to the Approvals queue.
- [ ] Meeting link (Google Calendar appointment schedule or Cal.com) inserted on request; `meeting_booked` stage when the poller sees the booking in Google Calendar (or a team member marks it).
- [ ] Notifications (email or Slack) for A-grade replies.
- [ ] Non-English replies flagged in the inbox (Claude still classifies them); answers stay in English.
- [ ] "Continue on WhatsApp?" opt-in after a positive reply, with consent stored (India first). WhatsApp Business Platform integration itself can follow in Phase 6.

**Done when:** a test reply "Sounds interesting, what would a new site cost?" moves the lead to `replied`, raises its grade, and shows a suggested answer for approval.

## Phase 6: Dashboard polish and analytics (week 10)

- [ ] Overview KPIs: discovered, qualified, contacted, reply rate, positive reply rate, meetings, won, cost per lead, cost per meeting.
- [ ] Campaign yield and service-need breakdown.
- [ ] Deliverability panel (bounce and complaint rates; auto-pause above thresholds).
- [ ] Compliance page: suppression list, data subject requests (export/delete), retention job (delete unconverted leads after 12 months).
- [ ] **Export / Share** button on Overview, Leads, Lead detail and Campaign pages, using current filters and chosen columns:
  - [ ] CSV (UTF-8 with BOM for Excel) and CRM presets for HubSpot, Zoho CRM and Pipedrive.
  - [ ] Excel workbook (Summary, Leads, Needs, Activity sheets).
  - [ ] PDF dashboard report (funnel, grades, India vs US, top 25 leads with reasons).
  - [ ] Single-file offline HTML dashboard (charts + sortable, searchable table, no internet needed).
  - [ ] JSON full export.
  - [ ] Optional Google Sheets push (off by default).
- [ ] Export rules: no Google Places fields (Maps link instead), suppressed contacts removed, `export_log` entry, optional password-protected ZIP, auto-delete after 30 days.
- [ ] "Confirm details" action so the team can save a business's name, phone and address as our own record for export.

## Phase 7: Learning loop (after ~200 closed leads)

- [ ] Train logistic regression on won/lost outcomes; compare against rule weights on a hold-out set; ship only if better calibrated.
- [ ] Prompt A/B tests for drafts using reply rate; record prompt version on every message.
- [ ] Reviewer rejection reasons summarised weekly to improve prompts.

---

## Phase 8: More countries and auto-translate (after India and US are stable)

- [ ] Add reviewed `country_policy` rows one at a time (UK, Canada, Australia, Singapore, UAE first; English works there).
- [ ] Language detection from website, listing and replies; preferred language per lead.
- [ ] Translation service behind an interface: Claude by default; Google Cloud Translation, Sarvam AI or IndicTrans2 for Indian languages; DeepL for European languages.
- [ ] Draft in English, translate, reviewer approves both side by side.
- [ ] Human-translated legal footers per language.
- [ ] Inbound translation to English for the team.
- [ ] Add `messages/<locale>.json` for the dashboard if non-English-speaking staff join.
- [ ] A/B test translated vs English outreach per country before turning it on by default.

## Improvement backlog (from `RESOURCES.md`)

- Open place datasets (Foursquare OS Places, Overture Maps) to cut Google API cost and keep a permanent map of businesses.
- Research agent on the Claude Agent SDK that writes a one-page brief per A-grade lead.
- Lookalike leads with `pgvector` embeddings of won clients.
- MCA and GST checks for Indian businesses; OpenCorporates for the US.
- Metabase (local container) for ad-hoc reports; CRM push to HubSpot or Zoho.
- Optional LAN mode so others in the same office can open the dashboard (off by default; password and local network only).
- n8n automations for the team, which also serve as live demos of our automation services.

## Launch checklist

- [ ] Legal review done: India (DPDP Act and Rules, TRAI), US (CAN-SPAM, TCPA, CCPA), Maps Platform terms, and the country table.
- [ ] Postal address, privacy notice and unsubscribe working in production.
- [ ] Sending domain warmed for 2 to 4 weeks; volume caps set low.
- [ ] Budgets and alerts on Google Cloud, Claude API, Brave Search.
- [ ] Kill switch tested.
- [ ] Backups and restore tested.

## Success metrics (first 90 days)

- ≥ 90% of contacted leads have at least one evidenced need.
- Positive reply rate ≥ 3%; spam complaint rate < 0.1%; hard bounce rate < 2%.
- A-grade leads convert to meetings at ≥ 3× the rate of C-grade leads (validates scoring).
- Reviewer approves ≥ 70% of drafts with light or no edits.

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| Google Maps terms limit storing Places data | Store place ID only, refresh on view, legal review |
| Custom Search JSON API ends 1 Jan 2027 | Not used; `SearchProvider` abstraction with Brave default |
| Domain reputation damage | Dedicated subdomain, warm-up, low caps, auto-pause on complaints |
| LLM writes inaccurate claims | Evidence-cited output, validator, mandatory human approval |
| Prompt injection from websites or replies | Treat as data, structured output, LLM cannot send |
| API cost overrun | Field masks, daily caps, `api_usage` tracking, budget alerts |
| Regulations differ by country | Per-country policy table blocks email where consent is required |
| DPDP duties start around May 2027 and rules may be clarified | Build to them now; review the India row every quarter |
| TRAI rules on B2B calls are in court | No cold calling in India; phone only after an email reply |
| Lower budgets for many Indian SMBs | INR deal bands in scoring; lead with websites and WhatsApp automation |
| English-only outreach lowers reply rates in some areas | Track reply rate by country and region; Phase 8 adds translation |

## Open questions (defaults chosen, revisit later)

- Target geography: decided. India and US are primary; other countries are added through the policy table, English only.
- Mailbox provider: default Google Workspace Gmail API; Zoho Mail over SMTP/IMAP for a low-budget pilot. Scale by adding warmed mailboxes, not by moving to SES (its terms forbid mail to people who did not opt in).
- CRM sync (HubSpot/Pipedrive/Zoho): out of scope for v1; use the CRM export presets.
- Hosting: decided. Local only; cloud hosting only if we outgrow one computer, and then the AI switches to the Claude API.
