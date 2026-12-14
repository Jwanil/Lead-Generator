import { chromium, type Browser } from 'playwright';
import type { SafeExportBundle } from '@leadgen/core/export';
import { renderReport } from './html';
import type { HtmlStrings } from './types';

/** Playwright page.setContent + page.pdf: funnel, grade split, India vs US, top 25 leads. */
export async function writePdf(
  b: SafeExportBundle,
  s: HtmlStrings,
  o?: { launch?: () => Promise<Browser> },
): Promise<Buffer> {
  const launch =
    o?.launch ??
    (() =>
      chromium.launch({
        executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
      }));
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent(renderReport(b, s, { interactive: false }));
    return Buffer.from(await page.pdf({ format: 'A4', printBackground: true }));
  } finally {
    await browser.close();
  }
}
