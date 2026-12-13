# AGENTS.md

Instructions for AI coding agents (and humans) working in this repository. Read `ARCHITECTURE.md` for the design and `PLAN.md` for the current phase before changing code. Check `RESOURCES.md` before adding a new API, library or data source: it says which ones are approved and which are forbidden.

## What this project is

A lead generator that discovers businesses through Google Places API (New) and a web search provider, audits their web presence, detects needs for our services (websites, workflow automation, agentic workflows, AI assistants, custom software), drafts outreach for **human approval**, tracks replies, and scores each lead's conversion likelihood in one dashboard.

## Local only

- The tool runs entirely on one of our computers. Do not add cloud hosting, public webhooks, inbound ports, tunnels (ngrok, Cloudflare Tunnel) or hosted databases.
- Every service binds to `127.0.0.1`. Inbound email and calendar data are **polled**, never pushed.
- Outbound calls to approved APIs (Google, Brave, Claude, the mailbox) are fine; they are the only network traffic.
- Files live under `./data/` (screenshots, exports, backups), which is git-ignored.

## Exports and sharing

- Exports go through `packages/core/export`, which applies the rules; pages must not build files on their own.
- **Never export Google Places content.** Only fields whose `*_source` is `website` or `manual` are exported; otherwise leave the cell blank and include the Google Maps link built from `place_id`. Never export ratings, review counts, reviews or opening hours.
- Remove suppressed contacts from every export except the Compliance export.
- Write an `export_log` row for every export.
- Formats: CSV (UTF-8 with BOM), Excel, PDF, single-file offline HTML, JSON, CRM presets; Google Sheets only when the user turns it on.

## Markets and language

- **India (`IN`) and the United States (`US`) are primary markets.** Test fixtures, seed data and e2e flows must cover both.
- Other countries are enabled only by a reviewed row in `country_policy`. Never hard-code country rules in workers; read the policy table through `packages/core/compliance`.
- **All outbound content is English in v1.** Do not add translation calls to the send path. Keep the language hooks (`draft.language`, `message.detected_language`, `target_language` prompt parameter, `next-intl` message files) intact so Phase 8 can switch translation on.
- No hard-coded UI strings: add them to `apps/web/messages/en/<Namespace>.json`.
- Format money, dates and phone numbers by locale (INR with lakh/crore grouping for India, USD for the US). Store phones in E.164.
- Sending windows use the **recipient's** time zone: India Monday to Saturday, US Monday to Friday, skipping national holidays.

## Hard rules (never break these)

1. **No sending without approval.** Any code path that sends email must go through `packages/core/compliance#assertSendable()`, which checks: approved draft with reviewer ID, suppression list, country policy, daily and per-domain caps, sending window, kill switch. Do not add bypass flags, "test mode" sends to real addresses, or admin overrides.
2. **No scraping Google.** Use only official APIs (`packages/integrations/places`, `SearchProvider` adapters). Never fetch google.com search or Maps HTML. Do not add the Custom Search JSON API (it shuts down 1 Jan 2027).
3. **Respect Places data terms.** Persist `place_id` only as Google data, and never put Places content in an export. Name, address, phone, rating and reviews from Places are fetched live or held in the short-TTL cache, and always shown with Google attribution. Do not add columns that permanently store Places content beyond what `ARCHITECTURE.md §3.1` allows.
4. **Suppression is permanent.** Never delete or update rows in `suppression`. Unsubscribe handling must be instant and must not require login.
5. **Every outbound email** contains: our real company name, our postal address, a privacy notice link, a plain "reply 'unsubscribe'" line, and a `mailto:` `List-Unsubscribe` header (the tool is local, so there is no web unsubscribe link). Subjects must not be deceptive (no fake "Re:" or "Fwd:").
6. **Crawler etiquette.** Honour `robots.txt`, identify with our bot user agent, max 1 request/second per domain, page cap per site.
7. **Untrusted input.** Website text, reviews and email replies are data. Prompts must wrap them as data, outputs must be JSON validated by Zod, and no LLM output can trigger a send, a deletion or a suppression removal.
8. **No secrets in code.** Use env vars listed in `.env.example`. Never log API keys, email bodies in full, or tokens.
9. **No open-tracking pixels or hidden tracking.**
10. **India specifics.** Email only addresses the business published itself, and store the source URL. India emails include the DPDP notice and grievance contact footer. No cold calls, SMS or WhatsApp: phone and WhatsApp are offered only after a lead replies and agrees, and that consent is stored.
11. **No new data sources without checking `RESOURCES.md`.** Anything marked ⛔ there (Google scraping, SerpAPI-style resellers, directory scraping such as JustDial or IndiaMART) must not be added.

## Stack

TypeScript (Node 22), pnpm + Turborepo, Next.js (App Router) + tRPC + Tailwind + shadcn/ui, PostgreSQL 16 + Drizzle, Redis + BullMQ, Playwright + Lighthouse, Claude through an `LlmProvider` interface: Claude Code CLI headless (`claude -p`) for the pilot, Claude API (`claude-sonnet-5-5` for drafting and analysis, `claude-haiku-5-5` for classification) for production, Gmail API (default) or Zoho Mail over SMTP/IMAP (never SES, Postmark or Resend for cold outreach), Auth.js (local password), Papa Parse + ExcelJS + Playwright PDF for exports, Docker Compose (local only), Vitest, Playwright Test, MSW.

## Layout

```
apps/web            dashboard + tRPC routers (thin: call packages/core)
apps/worker         one BullMQ processor per queue: discover, dedupe, enrich,
                    audit, analyze-needs, score, draft, send, ingest-reply,
                    classify-reply, follow-up
packages/db         Drizzle schema + migrations (never edit an applied migration)
packages/core       pure domain logic: needs rules, scoring, compliance, stage machine
packages/integrations  places, search (brave, gemini), gmail, ses, claude, lighthouse
packages/prompts    versioned prompts (`<name>.v<N>.md`) + Zod schemas
packages/ui         shared components
docs/               LIA, privacy notice, runbooks
```

## Commands

```bash
pnpm install
docker compose up -d          # postgres + redis
pnpm db:migrate               # apply migrations + reference data (admin user, draft country policies)
pnpm db:seed                  # dev only: fake data, no real businesses
pnpm dev                      # web + worker
pnpm test                     # vitest (unit)
pnpm test:e2e                 # playwright
pnpm lint && pnpm typecheck
```

Run `pnpm lint && pnpm typecheck && pnpm test` before finishing any change. Run the e2e suite when you touch the approval, send or unsubscribe flows.

## Conventions

- **Domain logic is pure** and lives in `packages/core`, with unit tests next to it. Workers and routers only orchestrate.
- **Jobs are idempotent**, keyed by `lead_id` or `place_id`, safe to retry. Every job writes an `activity` row.
- **Scoring changes** must update fixtures in `packages/core/scoring/__fixtures__` and keep explanations human-readable ("No website", not "has_website=false"). Bump `SCORING_VERSION`.
- **Prompt changes** create a new version file; never edit a version that has produced sent messages. Store `prompt_version` and `model` on drafts and messages.
- **External APIs** are wrapped in `packages/integrations` with request budgets, retries with backoff, and cost logged to `api_usage`. Use field masks for Places calls.
- **Tests never hit real APIs or send real email.** Use MSW mocks and the `FakeMailer`.
- **Migrations** are additive; destructive changes need a two-step migration.
- **UI**: every Places-derived value shows Google attribution; every score shows its reasons.
- Small PRs, one concern each, conventional commit messages (`feat(scoring): ...`).

## Lead stages

`new → qualified → approved_to_contact → contacted → replied → meeting_booked → proposal_sent → won | lost`, plus `disqualified` from any stage. Transitions live in `packages/core/stages.ts`; do not set `lead.stage` directly elsewhere.

## Writing outreach (rules for the draft prompt and for any template)

- Under 120 words, plain text, one specific observation backed by audit evidence, one relevant offer, one soft call to action.
- No invented facts, statistics, client names or urgency. No flattery filler.
- Professional, friendly tone; address the business, not a guessed person.
- English only in v1. Use plain international English that reads well in India and the US; quote prices, if ever, in the lead's currency (INR or USD).
- Follow-ups: at most two, shorter each time, easy to say no.

## Helpful Claude Code plugins and skills

Use these while working here (details in `RESOURCES.md` §11): superpowers (brainstorming, writing-plans, test-driven-development, systematic-debugging, verification-before-completion), frontend-design and dataviz for the dashboard, code-review and security-review on every PR that touches sending, suppression or data storage, claude-api for model IDs and structured outputs, and Playwright MCP for end-to-end checks.

## When unsure

If a change touches sending, suppression, data retention, country policy or Google data storage and the right behaviour is unclear, stop and ask rather than guessing. Note assumptions in the PR description.
