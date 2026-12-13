/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 34 implements this */
import type { Browser } from 'playwright';
import type { SafeExportBundle } from '@leadgen/core/export';
import { NotImplementedError } from '../not-implemented';
import type { HtmlStrings } from './types';

/** Playwright page.setContent + page.pdf */
export async function writePdf(
  b: SafeExportBundle,
  s: HtmlStrings,
  o?: { launch?: () => Promise<Browser> },
): Promise<Buffer> {
  throw new NotImplementedError('writePdf');
}
