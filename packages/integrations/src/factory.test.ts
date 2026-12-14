import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Redis } from 'ioredis';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { MemoryUsageTracker } from '@leadgen/core/usage';
import { FakePerformanceAuditor, LocalLighthouseAuditor, PageSpeedAuditor } from './audit/perf';
import { FakeRenderer, PlaywrightRenderer } from './audit/renderer';
import { FakeCalendarClient } from './calendar/fake';
import { FixtureSiteFetcher } from './crawler/fixture-fetcher';
import { FakeMxResolver } from './crawler/mx';
import {
  IntegrationConfigError,
  chromiumInstalled,
  createIntegrations,
  integrationKeyStatus,
  loadIntegrationEnv,
} from './factory';
import { ClaudeApiProvider } from './llm/claude-api';
import { ClaudeCodeCliProvider } from './llm/claude-code';
import { FakeLlmProvider } from './llm/fake';
import { FakeMailer } from './mail/fake-mailer';
import { FakeMailboxPoller } from './mail/fake-poller';
import { GmailMailer } from './mail/gmail-mailer';
import { ImapPoller } from './mail/imap-poller';
import { ZohoMailer } from './mail/zoho-mailer';
import { NullNotifier } from './notify/null';
import { FakePlacesClient } from './places/fake';
import { GooglePlacesClient } from './places/google';
import { FakeSearchProvider } from './search/fake';

const deps = {
  usage: new MemoryUsageTracker(),
  // The factory only hands Redis to RedisPlacesCache; nothing connects in these tests.
  redis: {} as Redis,
  logger: pino({ level: 'silent' }),
  dataDir: '/tmp/leadgen-factory-test',
  mailboxes: [
    { id: 'in', country: 'IN', fromAddress: 'outreach-in@example.com' },
    { id: 'us', country: 'US', fromAddress: 'outreach-us@example.com' },
  ],
};

function configError(fn: () => unknown): IntegrationConfigError {
  try {
    fn();
  } catch (err) {
    if (err instanceof IntegrationConfigError) return err;
    throw err;
  }
  throw new Error('expected IntegrationConfigError');
}

describe('createIntegrations', () => {
  it('gives every fake (or off/none) with the default env', () => {
    const i = createIntegrations({}, deps);
    expect(i.places).toBeInstanceOf(FakePlacesClient);
    expect(i.search).toBeInstanceOf(FakeSearchProvider);
    expect(i.grounding).toBeNull();
    expect(i.siteFetcher).toBeInstanceOf(FixtureSiteFetcher);
    expect(i.mx).toBeInstanceOf(FakeMxResolver);
    expect(i.perf).toBeInstanceOf(FakePerformanceAuditor);
    expect(i.llm).toBeInstanceOf(FakeLlmProvider);
    expect(i.calendar).toBeInstanceOf(FakeCalendarClient);
    expect(i.notifier).toBeInstanceOf(NullNotifier);
    expect(i.sheets).toBeNull();
    expect([...i.mailers.keys()]).toEqual(['in', 'us']);
    expect(i.mailers.get('in')).toBeInstanceOf(FakeMailer);
    expect(i.pollers.get('us')).toBeInstanceOf(FakeMailboxPoller);
  });

  it('uses the offline Playwright renderer only when a Chromium executable exists', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pw-browsers-'));
    try {
      expect(chromiumInstalled(dir)).toBe(false);
      expect(createIntegrations({ PLAYWRIGHT_BROWSERS_PATH: dir }, deps).renderer).toBeInstanceOf(
        FakeRenderer,
      );
      expect(
        createIntegrations({ PLAYWRIGHT_BROWSERS_PATH: '/nonexistent/pw' }, deps).renderer,
      ).toBeInstanceOf(FakeRenderer);
      mkdirSync(join(dir, 'chromium-1234', 'chrome-linux'), { recursive: true });
      writeFileSync(join(dir, 'chromium-1234', 'chrome-linux', 'chrome'), '');
      expect(chromiumInstalled(dir)).toBe(true);
      expect(createIntegrations({ PLAYWRIGHT_BROWSERS_PATH: dir }, deps).renderer).toBeInstanceOf(
        PlaywrightRenderer,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('treats the empty .env.example values as unset', () => {
    const i = createIntegrations(
      { PLACES_PROVIDER: '', LLM_PROVIDER: '', MAILER: '', GOOGLE_MAPS_API_KEY: '' },
      deps,
    );
    expect(i.places).toBeInstanceOf(FakePlacesClient);
    expect(loadIntegrationEnv({ CRAWL_MAX_PAGES: '' }).CRAWL_MAX_PAGES).toBe(10);
  });

  it('PLACES_PROVIDER=google without a key throws and names GOOGLE_MAPS_API_KEY', () => {
    const err = configError(() => createIntegrations({ PLACES_PROVIDER: 'google' }, deps));
    expect(err.missing).toEqual(['GOOGLE_MAPS_API_KEY']);
    expect(err.message).toContain('GOOGLE_MAPS_API_KEY');
    // An empty key is missing too.
    expect(
      configError(() =>
        createIntegrations({ PLACES_PROVIDER: 'google', GOOGLE_MAPS_API_KEY: ' ' }, deps),
      ).missing,
    ).toEqual(['GOOGLE_MAPS_API_KEY']);
  });

  it('selects real providers when their keys are present', () => {
    const i = createIntegrations(
      {
        PLACES_PROVIDER: 'google',
        GOOGLE_MAPS_API_KEY: 'test-maps-key',
        PERF_PROVIDER: 'pagespeed',
        LLM_PROVIDER: 'claude-api',
        ANTHROPIC_API_KEY: 'test-anthropic-key',
        MAILER: 'zoho',
        ZOHO_USER_IN: 'in@example.com',
        ZOHO_PASSWORD_IN: 'x',
        ZOHO_USER_US: 'us@example.com',
        ZOHO_PASSWORD_US: 'y',
      },
      deps,
    );
    expect(i.places).toBeInstanceOf(GooglePlacesClient);
    expect(i.perf).toBeInstanceOf(PageSpeedAuditor);
    expect(i.llm).toBeInstanceOf(ClaudeApiProvider);
    expect(i.mailers.get('us')).toBeInstanceOf(ZohoMailer);
    expect(i.pollers.get('in')).toBeInstanceOf(ImapPoller);
    expect(createIntegrations({ PERF_PROVIDER: 'lighthouse' }, deps).perf).toBeInstanceOf(
      LocalLighthouseAuditor,
    );
    expect(createIntegrations({ LLM_PROVIDER: 'claude-code' }, deps).llm).toBeInstanceOf(
      ClaudeCodeCliProvider,
    );
  });

  it('lists every missing key at once, per mailbox country for mail', () => {
    const err = configError(() =>
      createIntegrations(
        {
          MAILER: 'gmail',
          GOOGLE_OAUTH_CLIENT_ID: 'id',
          GMAIL_REFRESH_TOKEN_IN: 'r',
          NOTIFIER: 'slack',
          GSHEETS_ENABLED: 'true',
        },
        deps,
      ),
    );
    expect(err.missing).toEqual([
      'GOOGLE_OAUTH_CLIENT_SECRET',
      'GMAIL_REFRESH_TOKEN_US',
      'SLACK_WEBHOOK_URL',
      'GSHEETS_SPREADSHEET_ID',
      'GSHEETS_REFRESH_TOKEN',
    ]);
    const ok = createIntegrations(
      {
        MAILER: 'gmail',
        GOOGLE_OAUTH_CLIENT_ID: 'id',
        GOOGLE_OAUTH_CLIENT_SECRET: 's',
        GMAIL_REFRESH_TOKEN_IN: 'r1',
        GMAIL_REFRESH_TOKEN_US: 'r2',
      },
      deps,
    );
    expect(ok.mailers.get('in')).toBeInstanceOf(GmailMailer);
  });

  it('rejects an unknown selector value', () => {
    const err = configError(() => createIntegrations({ LLM_PROVIDER: 'gpt' }, deps));
    expect(err.invalid).toEqual(['LLM_PROVIDER']);
  });
});

describe('integrationKeyStatus', () => {
  it('reports key names only, never values', () => {
    const status = integrationKeyStatus(
      { SEARCH_PROVIDER: 'brave', BRAVE_SEARCH_API_KEY: 'super-secret-value' },
      deps.mailboxes,
    );
    expect(status.find((s) => s.area === 'search')).toEqual({
      area: 'search',
      selected: 'brave',
      required: ['BRAVE_SEARCH_API_KEY'],
      missing: [],
    });
    expect(JSON.stringify(status)).not.toContain('super-secret-value');
    expect(status.map((s) => s.area)).toEqual([
      'places',
      'search',
      'grounding',
      'perf',
      'llm',
      'mail',
      'calendar',
      'notify',
      'sheets',
    ]);
  });
});
