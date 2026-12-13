import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chromiumInstalled } from '../factory';
import { fixtureHtml } from './fixtures';
import { FakeRenderer, PlaywrightRenderer } from './renderer';

const tmp = () => mkdtempSync(join(tmpdir(), 'render-'));
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

describe('FakeRenderer', () => {
  it('serves the given html, detects viewport meta, writes a placeholder png', async () => {
    const path = join(tmp(), 'shots', 'a.png');
    const r = new FakeRenderer();
    const ok = await r.render('https://sharmadental.example/', {
      screenshotPath: path,
      html: fixtureHtml('in-clinic-home'),
    });
    expect(ok.html).toContain('Sharma Dental');
    expect(ok.mobileViewportOk).toBe(true);
    expect(ok.screenshotPath).toBe(path);
    expect(readFileSync(path).subarray(0, 4)).toEqual(PNG);
    const bad = await r.render('https://x.example/', {
      screenshotPath: join(tmp(), 'b.png'),
      html: fixtureHtml('in-clinic-price-list'),
    });
    expect(bad.mobileViewportOk).toBe(false);
  });
});

const hasChrome = !!process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || chromiumInstalled();

describe('PlaywrightRenderer', () => {
  it.skipIf(!hasChrome)(
    'offline mode serves o.html, blocks network and saves a screenshot',
    async () => {
      const path = join(tmp(), 'shot.png');
      const r = new PlaywrightRenderer({
        userAgent: 'LeadGenAuditBot/1.0 (+https://x.example)',
        offline: true,
      });
      try {
        const res = await r.render('https://sharmadental.example/', {
          screenshotPath: path,
          html: fixtureHtml('in-clinic-home'),
        });
        expect(res.html).toContain('Sharma Dental Clinic');
        expect(res.mobileViewportOk).toBe(true);
        expect(res.screenshotPath).toBe(path);
        expect(existsSync(path)).toBe(true);
      } finally {
        await r.close();
      }
    },
    60_000,
  );
});
