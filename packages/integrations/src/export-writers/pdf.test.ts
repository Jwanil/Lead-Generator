import { chromium } from 'playwright';
import { describe, expect, it } from 'vitest';
import { writePdf } from './pdf';
import { bundle, STRINGS } from './test-fixtures';

const exe = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? '/usr/bin/google-chrome';
const launch = () => chromium.launch({ executablePath: exe });

async function canLaunch() {
  try {
    const b = await launch();
    await b.close();
    return true;
  } catch {
    return false;
  }
}
const ok = await canLaunch();

describe('writePdf', () => {
  it.skipIf(!ok)('renders a PDF', async () => {
    const pdf = await writePdf(bundle(), STRINGS, { launch });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
  });
});

describe('PDF report content', () => {
  it('has the funnel, grade split, India vs US and top leads with reasons', async () => {
    const { renderReport } = await import('./html');
    const html = renderReport(bundle(), STRINGS, { interactive: false });
    for (const t of [STRINGS.byStage, STRINGS.byGrade, STRINGS.byCountry, STRINGS.topLeads]) {
      expect(html).toContain(t);
    }
    expect(html).toContain('No website');
    expect(html).not.toContain('<script>');
  });
});
