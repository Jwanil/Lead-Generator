import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import * as cheerio from 'cheerio';
import type { Browser } from 'playwright';
import type { PageRenderer, RenderResult } from './types';

const MOBILE = { width: 390, height: 844 };

/** Smallest valid PNG (1x1 transparent) used by FakeRenderer as a stand-in screenshot. */
const PLACEHOLDER_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

export function htmlHasMobileViewport(html: string): boolean {
  const content = cheerio.load(html)('meta[name="viewport" i]').attr('content') ?? '';
  return /width\s*=\s*device-width/i.test(content);
}

export class PlaywrightRenderer implements PageRenderer {
  private browser: Browser | null = null;
  /** offline: fake mode, block all network and serve o.html */
  constructor(private readonly o: { userAgent: string; offline?: boolean }) {}

  private async launch(): Promise<Browser> {
    if (!this.browser) {
      const { chromium } = await import('playwright');
      const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined;
      this.browser = await chromium.launch({ headless: true, executablePath });
    }
    return this.browser;
  }

  async render(url: string, o: { screenshotPath: string; html?: string }): Promise<RenderResult> {
    const browser = await this.launch();
    const context = await browser.newContext({
      userAgent: this.o.userAgent,
      viewport: MOBILE,
      deviceScaleFactor: 1,
    });
    try {
      const page = await context.newPage();
      const serve = o.html !== undefined;
      if (serve || this.o.offline) {
        let served = false;
        await page.route('**', (r) => {
          const req = r.request();
          if (serve && !served && req.isNavigationRequest() && req.frame() === page.mainFrame()) {
            served = true;
            return r.fulfill({
              status: 200,
              contentType: 'text/html; charset=utf-8',
              body: o.html,
            });
          }
          return this.o.offline ? r.abort() : r.continue();
        });
      }
      await page.goto(url, { waitUntil: 'load', timeout: 30_000 });
      // Evaluated as a string: this package compiles without DOM typings.
      const mobileViewportOk = await page.evaluate<boolean>(`(() => {
        const meta = document.querySelector('meta[name="viewport" i]')?.getAttribute('content') ?? '';
        return /width\\s*=\\s*device-width/i.test(meta) && document.documentElement.scrollWidth <= ${MOBILE.width};
      })()`);
      mkdirSync(dirname(o.screenshotPath), { recursive: true });
      await page.screenshot({ path: o.screenshotPath, fullPage: true, type: 'png' });
      return { html: await page.content(), mobileViewportOk, screenshotPath: o.screenshotPath };
    } finally {
      await context.close();
    }
  }

  async close(): Promise<void> {
    const b = this.browser;
    this.browser = null;
    if (b) await b.close();
  }
}

export class FakeRenderer implements PageRenderer {
  constructor() {}
  async render(_url: string, o: { screenshotPath: string; html?: string }): Promise<RenderResult> {
    const html = o.html ?? '';
    mkdirSync(dirname(o.screenshotPath), { recursive: true });
    writeFileSync(o.screenshotPath, PLACEHOLDER_PNG);
    return {
      html,
      mobileViewportOk: htmlHasMobileViewport(html),
      screenshotPath: o.screenshotPath,
    };
  }
  async close(): Promise<void> {}
}
