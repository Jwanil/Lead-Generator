import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { BudgetGuard, UsageRecorder } from '@leadgen/core/usage';
import { FakeRenderer, PlaywrightRenderer } from './audit/renderer';
import { FakePerformanceAuditor, LocalLighthouseAuditor, PageSpeedAuditor } from './audit/perf';
import type { PageRenderer, PerformanceAuditor } from './audit/types';
import { FakeCalendarClient } from './calendar/fake';
import { GoogleCalendarClient } from './calendar/google';
import type { CalendarClient } from './calendar/types';
import { FixtureSiteFetcher } from './crawler/fixture-fetcher';
import { DnsMxResolver, FakeMxResolver } from './crawler/mx';
import { PoliteSiteFetcher } from './crawler/polite-fetcher';
import { botUserAgent, type MxResolver, type SiteFetcher } from './crawler/types';
import { GoogleOAuth } from './google/oauth';
import { ClaudeApiProvider } from './llm/claude-api';
import { ClaudeCodeCliProvider } from './llm/claude-code';
import { FakeLlmProvider } from './llm/fake';
import type { LlmProvider } from './llm/types';
import { FakeMailer } from './mail/fake-mailer';
import { FakeMailboxPoller } from './mail/fake-poller';
import { GmailMailer } from './mail/gmail-mailer';
import { GmailPoller } from './mail/gmail-poller';
import { ImapPoller } from './mail/imap-poller';
import type { MailboxPoller, Mailer } from './mail/types';
import { ZohoMailer } from './mail/zoho-mailer';
import { NullNotifier } from './notify/null';
import { SlackNotifier } from './notify/slack';
import type { Notifier } from './notify/types';
import { RedisPlacesCache } from './places/cache';
import { FakePlacesClient } from './places/fake';
import { GooglePlacesClient } from './places/google';
import type { PlacesClient } from './places/types';
import { BraveSearchProvider } from './search/brave';
import { FakeSearchProvider } from './search/fake';
import { GeminiGroundingProvider } from './search/gemini';
import type { GroundingProvider, SearchProvider } from './search/types';
import { GoogleSheetsClient } from './sheets/google';
import type { SheetsClient } from './sheets/types';

// Every external service is picked by an env var whose default is the fake (or off/none). A
// real provider with missing keys throws IntegrationConfigError naming the keys; there is no
// silent fallback to a fake. Empty values (`KEY=` in .env.example) count as unset.

const blank = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const choice = <T extends string>(values: readonly [T, ...T[]], fallback: T) =>
  z.preprocess(blank, z.enum(values).default(fallback));
const optional = z.preprocess(blank, z.string().optional());
const withDefault = (fallback: string) => z.preprocess(blank, z.string().default(fallback));
const int = (fallback: number) =>
  z.preprocess(blank, z.coerce.number().int().nonnegative().default(fallback));

export const integrationEnvSchema = z.object({
  PLACES_PROVIDER: choice(['fake', 'google'], 'fake'),
  GOOGLE_MAPS_API_KEY: optional,
  PLACES_CACHE_TTL_SECONDS: int(3600),
  SEARCH_PROVIDER: choice(['fake', 'brave'], 'fake'),
  BRAVE_SEARCH_API_KEY: optional,
  GEMINI_GROUNDING: choice(['off', 'on'], 'off'),
  GEMINI_API_KEY: optional,
  GEMINI_MODEL: withDefault('gemini-2.5-flash'),
  SITE_FETCH_MODE: choice(['fake', 'live'], 'fake'),
  BOT_INFO_URL: withDefault('https://example.com/bot'),
  CRAWL_MAX_PAGES: int(10),
  PERF_PROVIDER: choice(['fake', 'pagespeed', 'lighthouse'], 'fake'),
  LLM_PROVIDER: choice(['fake', 'claude-code', 'claude-api'], 'fake'),
  ANTHROPIC_API_KEY: optional,
  CLAUDE_CLI_PATH: withDefault('claude'),
  LLM_BATCH_SIZE: int(20),
  LLM_BATCH_INTERVAL_MS: int(900_000),
  MAILER: choice(['fake', 'gmail', 'zoho'], 'fake'),
  MAILBOX_IN_FROM: withDefault('outreach-in@example.com'),
  MAILBOX_IN_UNSUBSCRIBE: withDefault('unsubscribe-in@example.com'),
  MAILBOX_US_FROM: withDefault('outreach-us@example.com'),
  MAILBOX_US_UNSUBSCRIBE: withDefault('unsubscribe-us@example.com'),
  GOOGLE_OAUTH_CLIENT_ID: optional,
  GOOGLE_OAUTH_CLIENT_SECRET: optional,
  ZOHO_SMTP_HOST: withDefault('smtppro.zoho.in'),
  ZOHO_SMTP_PORT: int(465),
  ZOHO_IMAP_HOST: withDefault('imappro.zoho.in'),
  ZOHO_IMAP_PORT: int(993),
  SEND_JITTER_MAX_MS: int(900_000),
  CALENDAR_PROVIDER: choice(['fake', 'google'], 'fake'),
  GOOGLE_CALENDAR_ID: optional,
  GOOGLE_CALENDAR_REFRESH_TOKEN: optional,
  MEETING_LINK_URL: optional,
  NOTIFIER: choice(['none', 'slack'], 'none'),
  SLACK_WEBHOOK_URL: optional,
  DASHBOARD_URL: withDefault('http://127.0.0.1:3000'),
  GSHEETS_ENABLED: z.preprocess(blank, z.enum(['true', 'false']).default('false')),
  GSHEETS_SPREADSHEET_ID: optional,
  GSHEETS_REFRESH_TOKEN: optional,
  PLAYWRIGHT_BROWSERS_PATH: optional,
});

export type IntegrationEnv = z.infer<typeof integrationEnvSchema>;
type EnvInput = Record<string, string | undefined>;

export class IntegrationConfigError extends Error {
  constructor(
    readonly missing: string[],
    readonly invalid: string[] = [],
  ) {
    const parts = [
      missing.length ? `missing ${missing.join(', ')}` : null,
      invalid.length ? `invalid value for ${invalid.join(', ')}` : null,
    ].filter(Boolean);
    super(`Integration config error: ${parts.join('; ')}`);
    this.name = 'IntegrationConfigError';
  }
}

/** Parses the integration env keys. Unknown selector values throw IntegrationConfigError. */
export function loadIntegrationEnv(env: EnvInput): IntegrationEnv {
  const r = integrationEnvSchema.safeParse(env);
  if (!r.success) {
    const keys = [...new Set(r.error.issues.map((i) => String(i.path[0])))];
    throw new IntegrationConfigError([], keys);
  }
  return r.data;
}

/** Per-mailbox env suffix: IN → GMAIL_REFRESH_TOKEN_IN, ZOHO_USER_IN, ZOHO_PASSWORD_IN. */
const suffix = (country: string) => country.toUpperCase();

export type IntegrationArea =
  'places' | 'search' | 'grounding' | 'perf' | 'llm' | 'mail' | 'calendar' | 'notify' | 'sheets';

/** Which provider each area uses and which env keys it needs. Key NAMES only, never values. */
export interface IntegrationKeyStatus {
  area: IntegrationArea;
  selected: string;
  required: string[];
  missing: string[];
}

export function integrationKeyStatus(
  env: EnvInput,
  mailboxes: { country: string }[] = [],
): IntegrationKeyStatus[] {
  const e = loadIntegrationEnv(env);
  const has = (k: string) => blank(env[k]) !== undefined;
  const status = (area: IntegrationArea, selected: string, required: string[]) => ({
    area,
    selected,
    required,
    missing: required.filter((k) => !has(k)),
  });
  const oauth = ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'];
  const countries = [...new Set(mailboxes.map((m) => suffix(m.country)))];
  const mailKeys =
    e.MAILER === 'gmail'
      ? [...oauth, ...countries.map((c) => `GMAIL_REFRESH_TOKEN_${c}`)]
      : e.MAILER === 'zoho'
        ? countries.flatMap((c) => [`ZOHO_USER_${c}`, `ZOHO_PASSWORD_${c}`])
        : [];
  return [
    status(
      'places',
      e.PLACES_PROVIDER,
      e.PLACES_PROVIDER === 'google' ? ['GOOGLE_MAPS_API_KEY'] : [],
    ),
    status(
      'search',
      e.SEARCH_PROVIDER,
      e.SEARCH_PROVIDER === 'brave' ? ['BRAVE_SEARCH_API_KEY'] : [],
    ),
    status('grounding', e.GEMINI_GROUNDING, e.GEMINI_GROUNDING === 'on' ? ['GEMINI_API_KEY'] : []),
    status('perf', e.PERF_PROVIDER, e.PERF_PROVIDER === 'pagespeed' ? ['GOOGLE_MAPS_API_KEY'] : []),
    status('llm', e.LLM_PROVIDER, e.LLM_PROVIDER === 'claude-api' ? ['ANTHROPIC_API_KEY'] : []),
    status('mail', e.MAILER, mailKeys),
    status(
      'calendar',
      e.CALENDAR_PROVIDER,
      e.CALENDAR_PROVIDER === 'google'
        ? [...oauth, 'GOOGLE_CALENDAR_ID', 'GOOGLE_CALENDAR_REFRESH_TOKEN']
        : [],
    ),
    status('notify', e.NOTIFIER, e.NOTIFIER === 'slack' ? ['SLACK_WEBHOOK_URL'] : []),
    status(
      'sheets',
      e.GSHEETS_ENABLED === 'true' ? 'google' : 'off',
      e.GSHEETS_ENABLED === 'true'
        ? [...oauth, 'GSHEETS_SPREADSHEET_ID', 'GSHEETS_REFRESH_TOKEN']
        : [],
    ),
  ];
}

/** Playwright's default browser cache, per platform. */
function defaultBrowsersPath(): string {
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Caches', 'ms-playwright');
  if (process.platform === 'win32')
    return join(process.env.LOCALAPPDATA ?? homedir(), 'ms-playwright');
  return join(homedir(), '.cache', 'ms-playwright');
}

const CHROMIUM_BINARIES = new Set([
  'chrome',
  'chrome.exe',
  'headless_shell',
  'headless_shell.exe',
  'Chromium',
]);

/** True when a Playwright Chromium executable exists under `dir` (default: Playwright's cache). */
export function chromiumInstalled(dir = defaultBrowsersPath()): boolean {
  // A runtime lookup outside the app: keep Next.js file tracing out of it.
  const find = (d: string, depth: number): boolean => {
    let entries;
    try {
      entries = readdirSync(/*turbopackIgnore: true*/ d, { withFileTypes: true });
    } catch {
      return false;
    }
    return entries.some((e) =>
      e.isDirectory()
        ? depth > 0 && find(join(d, e.name), depth - 1)
        : CHROMIUM_BINARIES.has(e.name),
    );
  };
  try {
    return readdirSync(/*turbopackIgnore: true*/ dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name.startsWith('chromium'))
      .some((e) => find(join(dir, e.name), 4));
  } catch {
    return false;
  }
}

export interface IntegrationDeps {
  usage: UsageRecorder & BudgetGuard;
  redis: Redis;
  logger: Logger;
  dataDir: string;
  mailboxes: { id: string; country: string; fromAddress: string }[];
}

export interface Integrations {
  places: PlacesClient;
  search: SearchProvider;
  grounding: GroundingProvider | null;
  siteFetcher: SiteFetcher;
  mx: MxResolver;
  renderer: PageRenderer;
  perf: PerformanceAuditor;
  llm: LlmProvider;
  /** keyed by mailbox id */
  mailers: Map<string, Mailer>;
  /** keyed by mailbox id */
  pollers: Map<string, MailboxPoller>;
  calendar: CalendarClient;
  notifier: Notifier;
  sheets: SheetsClient | null;
}

export function createIntegrations(env: EnvInput, deps: IntegrationDeps): Integrations {
  const e = loadIntegrationEnv(env);
  const missing = [...new Set(integrationKeyStatus(env, deps.mailboxes).flatMap((s) => s.missing))];
  if (missing.length) throw new IntegrationConfigError(missing);
  // Every key below was checked above, so the non-null assertions hold.
  const key = (k: string) => env[k]!.trim();
  const oauth = (refreshTokenKey: string) =>
    new GoogleOAuth({
      clientId: key('GOOGLE_OAUTH_CLIENT_ID'),
      clientSecret: key('GOOGLE_OAUTH_CLIENT_SECRET'),
      refreshToken: key(refreshTokenKey),
    });
  const { usage, dataDir } = deps;
  const userAgent = botUserAgent(e.BOT_INFO_URL);

  const places: PlacesClient =
    e.PLACES_PROVIDER === 'google'
      ? new GooglePlacesClient({
          apiKey: key('GOOGLE_MAPS_API_KEY'),
          usage,
          cache: new RedisPlacesCache({
            redis: deps.redis,
            ttlSeconds: e.PLACES_CACHE_TTL_SECONDS,
          }),
        })
      : new FakePlacesClient({ usage });

  const search: SearchProvider =
    e.SEARCH_PROVIDER === 'brave'
      ? new BraveSearchProvider({ apiKey: key('BRAVE_SEARCH_API_KEY'), usage })
      : new FakeSearchProvider();

  const grounding =
    e.GEMINI_GROUNDING === 'on'
      ? new GeminiGroundingProvider({ apiKey: key('GEMINI_API_KEY'), model: e.GEMINI_MODEL, usage })
      : null;

  const live = e.SITE_FETCH_MODE === 'live';
  const renderer: PageRenderer = live
    ? new PlaywrightRenderer({ userAgent })
    : chromiumInstalled(e.PLAYWRIGHT_BROWSERS_PATH || undefined)
      ? new PlaywrightRenderer({ userAgent, offline: true })
      : new FakeRenderer();

  const perf: PerformanceAuditor =
    e.PERF_PROVIDER === 'pagespeed'
      ? new PageSpeedAuditor({ apiKey: key('GOOGLE_MAPS_API_KEY'), usage })
      : e.PERF_PROVIDER === 'lighthouse'
        ? new LocalLighthouseAuditor()
        : new FakePerformanceAuditor();

  const llm: LlmProvider =
    e.LLM_PROVIDER === 'claude-api'
      ? new ClaudeApiProvider({ apiKey: key('ANTHROPIC_API_KEY'), usage })
      : e.LLM_PROVIDER === 'claude-code'
        ? new ClaudeCodeCliProvider({ cliPath: e.CLAUDE_CLI_PATH, usage })
        : new FakeLlmProvider();

  const mailers = new Map<string, Mailer>();
  const pollers = new Map<string, MailboxPoller>();
  for (const m of deps.mailboxes) {
    const cc = suffix(m.country);
    if (e.MAILER === 'gmail') {
      const auth = oauth(`GMAIL_REFRESH_TOKEN_${cc}`);
      mailers.set(
        m.id,
        new GmailMailer({ mailboxId: m.id, from: m.fromAddress, oauth: auth, usage }),
      );
      pollers.set(m.id, new GmailPoller({ mailboxId: m.id, oauth: auth, usage }));
    } else if (e.MAILER === 'zoho') {
      const user = key(`ZOHO_USER_${cc}`);
      const password = key(`ZOHO_PASSWORD_${cc}`);
      mailers.set(
        m.id,
        new ZohoMailer({
          mailboxId: m.id,
          from: m.fromAddress,
          host: e.ZOHO_SMTP_HOST,
          port: e.ZOHO_SMTP_PORT,
          user,
          password,
        }),
      );
      pollers.set(
        m.id,
        new ImapPoller({
          mailboxId: m.id,
          host: e.ZOHO_IMAP_HOST,
          port: e.ZOHO_IMAP_PORT,
          user,
          password,
        }),
      );
    } else {
      mailers.set(
        m.id,
        new FakeMailer({ mailboxId: m.id, outboxDir: join(dataDir, 'fake-outbox') }),
      );
      pollers.set(
        m.id,
        new FakeMailboxPoller({ mailboxId: m.id, inboxDir: join(dataDir, 'fake-inbox') }),
      );
    }
  }

  const calendar: CalendarClient =
    e.CALENDAR_PROVIDER === 'google'
      ? new GoogleCalendarClient({
          calendarId: key('GOOGLE_CALENDAR_ID'),
          oauth: oauth('GOOGLE_CALENDAR_REFRESH_TOKEN'),
          usage,
        })
      : new FakeCalendarClient({ bookingsDir: join(dataDir, 'fake-calendar') });

  const notifier: Notifier =
    e.NOTIFIER === 'slack'
      ? new SlackNotifier({ webhookUrl: key('SLACK_WEBHOOK_URL') })
      : new NullNotifier({ logger: deps.logger });

  const sheets =
    e.GSHEETS_ENABLED === 'true'
      ? new GoogleSheetsClient({ oauth: oauth('GSHEETS_REFRESH_TOKEN'), usage })
      : null;

  return {
    places,
    search,
    grounding,
    siteFetcher: live ? new PoliteSiteFetcher({ userAgent }) : new FixtureSiteFetcher(),
    mx: live ? new DnsMxResolver() : new FakeMxResolver(),
    renderer,
    perf,
    llm,
    mailers,
    pollers,
    calendar,
    notifier,
    sheets,
  };
}
