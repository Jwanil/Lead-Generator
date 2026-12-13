/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 34 implements this */
import type { SafeExportBundle } from '@leadgen/core/export';
import { NotImplementedError } from '../not-implemented';
import type { HtmlStrings } from './types';

/** one self-contained file */
export function writeHtml(b: SafeExportBundle, s: HtmlStrings): string {
  throw new NotImplementedError('writeHtml');
}
