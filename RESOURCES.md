# RESOURCES.md: Tools, APIs, plugins and references

A catalogue of what we can use to build the lead generator and improve it over time. Each entry says **what it is for**, **when we use it** (`v1` = in the first build, `later` = improvement, `optional` = alternative), and any **caution**.

Legend for cautions:
- ✅ safe to use as described
- ⚠️ usable with care (terms, cost or privacy limits noted)
- ⛔ do not use (breaks terms of service or the law)

Prices and terms change often: check the provider's page before signing up.

---

## 1. Finding businesses (discovery)

| Tool | Use | When | Notes |
|---|---|---|---|
| **Google Places API (New)** | Text Search, Nearby Search, Place Details for businesses in India, the US and elsewhere | v1 | ✅ Primary source. Use field masks to control cost. Store only `place_id` permanently; refresh other fields on view; show Google attribution. |
| **Google Geocoding API** | Turn city names into coordinates for the search grid | v1 | ✅ |
| **Google Address Validation API** | Clean up addresses for dedupe (supports US and India) | later | ✅ |
| **Brave Search API** | Find websites and social pages for businesses Places shows without a website | v1 | ✅ Default web search. Independent index, commercial use allowed. |
| **Gemini API: Grounding with Google Search** | Answer specific questions ("does X take online bookings?") backed by Google results | optional | ⚠️ Follow its display and storage rules. |
| **Exa** / **Tavily** | AI-oriented search APIs for research and enrichment | optional | ✅ Good for finding company descriptions and news. |
| **Foursquare OS Places** | Open dataset of 100M+ places (Apache 2.0) | later | ✅ Can be stored permanently; useful to cross-check and to keep our own map of businesses. |
| **Overture Maps (Places theme)** | Open places data from Meta, Microsoft, AWS and others (CDLA-Permissive) | later | ✅ Storable, good coverage in India and the US. |
| **OpenStreetMap via Overpass API** | Businesses tagged in OSM (ODbL) | later | ✅ Attribution needed; share-alike applies to derived databases. |
| **Yelp Fusion API** (US) | Extra US business data and categories | optional | ⚠️ Strict caching and display limits. |
| **Ministry of Corporate Affairs (MCA) data** (India) | Check company registration, incorporation date, paid-up capital | later | ✅ Public records; via the MCA portal or licensed data vendors. |
| **GST verification via a GSP** (India) | Confirm a business is active and its legal name | later | ⚠️ Use a licensed GST Suvidha Provider; do not scrape the GST portal. |
| **OpenCorporates API** | Company registry data for the US, UK and many countries | later | ⚠️ Paid for commercial use. |
| **Uber H3** | Hexagonal grid to tile cities for Nearby Search | v1 | ✅ Open-source library (`h3-js`). |
| Scraping google.com or Google Maps pages | | | ⛔ Breaks Google's terms. |
| **Google Custom Search JSON API** | | | ⛔ Shuts down on 1 January 2027. |
| SerpAPI, Serper and similar Google-results resellers | | | ⛔ for v1. They return scraped Google results; legal risk sits with us. |
| Apify "Google Maps scraper" actors | | | ⛔ Same reason. |
| Scraping JustDial, IndiaMART, Sulekha, Yellow Pages | | | ⛔ Their terms forbid it. Use them only for manual research. |

## 2. Website audit and need detection

| Tool | Use | When | Notes |
|---|---|---|---|
| **Playwright** | Load sites in a real browser, screenshots, find forms and widgets | v1 | ✅ |
| **Lighthouse** (node module) | Performance, SEO, accessibility, best-practice scores | v1 | ✅ |
| **PageSpeed Insights API** | Lighthouse + real-user field data from Google, no browser needed | v1 | ✅ Free with an API key; quota limits. |
| **Chrome UX Report (CrUX) API** | Real-user speed data for popular sites | later | ✅ |
| **webappanalyzer** (open-source Wappalyzer fingerprints) | Detect CMS, frameworks, booking, chat, e-commerce tools | v1 | ✅ Community-maintained fork of the old open Wappalyzer rules. |
| **Wappalyzer API** / **BuiltWith API** | Deeper tech detection and history | optional | ⚠️ Paid. |
| **SSL Labs API** | HTTPS and certificate quality | later | ✅ Rate-limited; cache results. |
| **RDAP / WHOIS** | Domain age and expiry | later | ✅ |
| **robots-parser** (npm) | Honour `robots.txt` in our crawler | v1 | ✅ |
| **Crawlee** | Polite crawling with queues and per-domain rate limits | v1 | ✅ Open source, works with Playwright. |
| **Firecrawl** | Turn a site into clean markdown for the LLM | optional | ⚠️ Paid; respects robots by default. |
| **Google Maps reviews (live via Places)** | Spot complaints like "never answers the phone" | v1 | ⚠️ Read live, summarise, do not store the review text. |

## 3. Contact discovery and verification

| Tool | Use | When | Notes |
|---|---|---|---|
| Business's own website (contact page, footer, `mailto:`) | Public role emails (`info@`, `contact@`) | v1 | ✅ Primary source. Record the page URL as proof it was published. |
| **libphonenumber-js** | Normalise India (+91) and US (+1) numbers | v1 | ✅ |
| **Reacher** (open source) | Check that an email address exists without sending | v1 | ✅ Self-host. |
| **ZeroBounce**, **NeverBounce**, **Kickbox** | Paid email verification | optional | ✅ Keeps bounce rate under 2%. |
| **Hunter.io** | Find published emails for a domain | optional | ⚠️ Use the "found on the web" sources only; no pattern-guessed personal emails. |
| **Apollo.io**, **Lusha**, **Snov.io**, **HubSpot Breeze Intelligence** (formerly Clearbit) | Company size, revenue, decision-makers | later | ⚠️ Check each vendor's data sourcing and GDPR/DPDP terms first. |

## 4. AI and agent tooling

| Tool | Use | When | Notes |
|---|---|---|---|
| **Claude API** (`claude-sonnet-5-5`, `claude-haiku-5-5`) | Need analysis, email drafting, reply classification, structured JSON output | v1 | ✅ |
| **Claude Agent SDK** | Build a research agent that investigates a lead with tools (search, fetch, audit) and writes a brief | later | ✅ |
| **Model Context Protocol (MCP) servers** | Give agents tools: Playwright MCP (browser), Postgres MCP (read-only), Gmail/Calendar MCP, Google Maps MCP | later | ⚠️ Read-only database access for agents; no send tools without approval. |
| **Zod** + **Anthropic SDK structured outputs** | Validate every LLM response | v1 | ✅ |
| **Langfuse** (open source) | LLM tracing, prompt versions, cost per lead, evaluations | v1 | ✅ Self-host or cloud. |
| **promptfoo** | Test prompts against fixtures before shipping a new version | v1 | ✅ Runs in CI. |
| **pgvector** | Embeddings for "find leads like our best clients" | later | ✅ Postgres extension. |
| **scikit-learn** / **XGBoost** (Python) or **ml.js** (TS) | Train the conversion model on won/lost outcomes | later | ✅ |

## 5. Sending, inbox and deliverability

| Tool | Use | When | Notes |
|---|---|---|---|
| **Google Workspace + Gmail API** | Send from real mailboxes, thread replies | v1 | ✅ Default. |
| **Gmail API `history.list` polling** / **IMAP** (`imapflow`) | Reply capture every few minutes from a local machine | v1 | ✅ No public endpoint needed. |
| **Gmail `users.watch` + Google Cloud Pub/Sub** | Push reply capture | not used | Needs a public endpoint; conflicts with local-only. |
| **Zoho Mail Lite** | Low-cost mailbox for a pilot (about ₹59 per user per month, billed yearly); send over SMTP, read replies over IMAP | v1 (budget) | ✅ The free plan has no IMAP, so it cannot be automated. |
| **Amazon SES** | Transactional mail and mail to opted-in contacts only | optional | ⛔ for cold outreach: SES terms allow only recipients who asked for your mail. |
| **Postmark**, **Resend** | Transactional mail (unsubscribe confirmations, alerts) | optional | ⚠️ Postmark forbids cold outreach on its platform; use it only for transactional mail. |
| **Instantly**, **Smartlead**, **lemlist** | Cold-email platforms with warm-up and inbox rotation | optional | ⚠️ Only if we stop sending ourselves; keep our approval step in front of them. |
| **Google Postmaster Tools** | Domain reputation and spam rate at Gmail | v1 | ✅ Free; required to watch the 0.1% complaint target. |
| **Microsoft SNDS** | Reputation at Outlook/Hotmail | v1 | ✅ Free. |
| **MXToolbox**, **mail-tester.com** | Check SPF, DKIM, DMARC and spam score before sending | v1 | ✅ |
| **DMARC report tools** (Postmark DMARC Digests, dmarcian, EasyDMARC) | Read DMARC reports | v1 | ✅ Free tiers. |
| **Cal.com** or **Google Calendar appointment schedules** | Meeting booking links | v1 | ✅ Local-only: read bookings by polling Google Calendar instead of webhooks. |
| **WhatsApp Business Platform (Cloud API)** | Follow up with leads who **opted in** (very common in India) | later | ⚠️ Business-initiated messages need prior opt-in and approved templates. Never for cold first contact. |
| **Twilio** / **Exotel** (India) | Click-to-call and call logging for human calls | later | ⚠️ India: TRAI rules ban telemarketing from ordinary 10-digit numbers. US: TCPA. Human-dialled only. |

## 6. Backend, data and jobs

| Tool | Use | When | Notes |
|---|---|---|---|
| **PostgreSQL 16** (+ `pg_trgm`, `pgvector`) | System of record | v1 | ✅ Neon, Supabase, Cloud SQL or RDS. |
| **Drizzle ORM** | Typed schema and migrations | v1 | ✅ |
| **Redis + BullMQ** | Job queues, rate limiting, schedules | v1 | ✅ |
| **Bull Board** | Web UI for queues | v1 | ✅ |
| **Temporal**, **Inngest**, **Trigger.dev** | Durable workflows if BullMQ gets complex | later | ✅ |
| **n8n** (self-host) | No-code automations for the team (Slack alerts, Sheets exports) | optional | ✅ Also doubles as a demo of our own automation services. |
| **Splink** (Python) | Better duplicate matching at scale | later | ✅ |
| **Testcontainers** | Real Postgres/Redis in tests | v1 | ✅ |
| **MSW** | Mock Google, Claude, Gmail in tests | v1 | ✅ |

## 7. Dashboard and analytics

| Tool | Use | When | Notes |
|---|---|---|---|
| **Next.js**, **React**, **Tailwind**, **shadcn/ui** | Dashboard | v1 | ✅ |
| **TanStack Table** / **TanStack Query** | Big filterable lead tables | v1 | ✅ |
| **Recharts** or **Tremor** | Funnel, grade and trend charts | v1 | ✅ |
| **Google Maps JavaScript API** or **MapLibre GL** + **deck.gl** | Map of leads by grade | later | ⚠️ Google tiles needed when showing Places data on a map. |
| **Metabase** (open source) | Ad-hoc reports on Postgres for non-developers | later | ✅ Read-only database user. |
| **PostHog** | Product analytics for our own dashboard usage | optional | ✅ |
| **next-intl** | All UI strings in message files from day one so translation is easy later | v1 | ✅ English only for now. |

## 8. CRM and integrations

| Tool | Use | When | Notes |
|---|---|---|---|
| **HubSpot CRM API** (free CRM) | Push won/qualified leads | later | ✅ |
| **Pipedrive API** | Same, if the team prefers it | optional | ✅ |
| **Twenty** (open-source CRM) | Self-hosted CRM option | optional | ✅ |
| **Zoho CRM** | Popular with Indian SMB teams | optional | ✅ |
| **Slack** / **Microsoft Teams** webhooks | Alerts for A-grade replies | v1 | ✅ |
| **Google Sheets API** | Optional push of the leads export to our own Drive | optional | ⚠️ Off by default; export only our own data, never Places fields. |

## 8a. Export and sharing (local-only tool)

| Tool | Use | When | Notes |
|---|---|---|---|
| **Papa Parse** | CSV export with correct quoting; UTF-8 BOM for Excel | v1 | ✅ |
| **ExcelJS** | Multi-sheet `.xlsx` with filters, frozen headers, colour-coded grades | v1 | ✅ |
| **Playwright `page.pdf()`** | PDF dashboard report from a print-styled page | v1 | ✅ Already in the stack. |
| **Vite single-file build** (`vite-plugin-singlefile`) | Offline HTML dashboard: one file with charts and a searchable table | v1 | ✅ Opens in any browser with no internet. |
| **archiver** + **archiver-zip-encrypted** | Password-protected ZIP for sharing exports | v1 | ✅ AES-256. |
| **HubSpot / Zoho CRM / Pipedrive import templates** | Column presets so a CSV imports cleanly | v1 | ✅ |
| **Google Drive / WhatsApp / email** | Ways to send the exported file | v1 | ✅ The user chooses; the tool only writes the file. |

## 9. Translation (later phase)

The current spec is **English only** in every country. These are the options for the auto-translate phase.

| Tool | Use | Notes |
|---|---|---|
| **Claude** | Translate drafts and replies with tone kept; already in the stack | ✅ Good default; reviewer sees both versions. |
| **Google Cloud Translation API** | Broad language coverage, including Hindi, Tamil, Telugu, Marathi, Bengali, Gujarati, Kannada, Malayalam | ✅ |
| **Sarvam AI** (Indian company) | Translation and detection for Indian languages | ✅ Strong on Indic languages. |
| **IndicTrans2** (AI4Bharat, open source) | Self-hosted Indic translation | ✅ Needs a GPU host. |
| **DeepL API** | High-quality European languages | ✅ |
| **CLD3 / franc** | Detect the language of a reply | ✅ Open source. |

## 10. DevOps, security and quality

| Tool | Use | When |
|---|---|---|
| **GitHub Actions** | CI: lint, typecheck, test, build, prompt evals | v1 |
| **Docker Desktop** / **Docker Compose** (or Podman) | Runs the whole local stack | v1 |
| **Google Cloud Run** / **Vercel** / **AWS** | Cloud hosting | not used | Local-only decision; revisit only if we outgrow one computer. |
| `.env.local` + OS keychain (**keytar** / macOS Keychain / Windows Credential Manager) | Secrets on the local machine | v1 |
| **pino** logs + **Bull Board** | Local logs and queue monitoring | v1 |
| **Sentry** (free tier) | Error reports | optional | Sends error data to Sentry's cloud; keep personal data out of it. |
| **restic** or **Borg** | Encrypted backups of `pg_dump` files to an external drive | v1 |
| **Renovate** | Dependency updates | v1 |
| **Biome** or **ESLint + Prettier** | Lint and format | v1 |
| **Storybook** | UI component catalogue | later |
| **Semgrep**, **Gitleaks**, **npm audit** | Security scanning and secret leaks | v1 |
| **k6** | Load tests for the queue workers | later |

## 11. Claude Code plugins and skills for building it

These are available in Claude Code and help while developing this repo.

| Plugin / skill | Use |
|---|---|
| **superpowers** (brainstorming, writing-plans, executing-plans, test-driven-development, systematic-debugging, verification-before-completion) | Plan each phase, build test-first, debug methodically |
| **frontend-design** | Give the dashboard a clean, deliberate look |
| **dataviz** | Design the funnel, grade and trend charts |
| **design: ux-copy, accessibility-review, design-critique** | Button labels, empty states, contrast and keyboard checks |
| **code-review** and **security-review** | Review every PR, especially the send and unsubscribe paths |
| **simplify** | Clean up code after features land |
| **claude-api** | Correct model IDs, structured outputs, prompt caching to cut LLM cost |
| **Playwright MCP** | Let Claude drive a browser to test the dashboard end to end |
| **GitHub MCP / `gh` CLI** | Issues, PRs and CI from Claude Code |

## 12. Legal and compliance references

**India (primary)**
- Digital Personal Data Protection Act, 2023 and DPDP Rules, 2025 (notified 14 November 2025; most duties, including notice, security, retention and data-principal rights, apply from about 14 May 2027).
- Information Technology Act, 2000 and the SPDI Rules (until DPDP fully replaces them).
- TRAI Telecom Commercial Communications Customer Preference Regulations (TCCCPR) 2018, amended February 2025: rules for commercial calls and SMS, DND/NCPR, ban on telemarketing from ordinary 10-digit numbers.

**United States (primary)**
- CAN-SPAM Act (FTC compliance guide).
- TCPA and the National Do Not Call Registry (calls and texts).
- CCPA/CPRA (California; covers business-contact data since 2023) and other state privacy laws.

**Other countries (English-only outreach, policy table decides)**
- UK GDPR + PECR (ICO direct-marketing guidance).
- EU GDPR + national ePrivacy laws (Germany, Austria and others need consent even for B2B email).
- Canada CASL.
- Australia Spam Act 2003.
- Singapore PDPA + Spam Control Act.
- UAE PDPL.

**Platform rules**
- Google Maps Platform Terms and Places API policies.
- Gmail and Yahoo bulk-sender requirements (SPF, DKIM, DMARC, one-click unsubscribe, complaint rate under 0.3%).
- WhatsApp Business Messaging Policy.

> These references are a starting list, not legal advice. Get counsel in India and the US to sign off the country policy table before launch.
