/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 17 implements this */
import type { UsageRecorder } from '@leadgen/core/usage';
import type { GoogleOAuth } from '../google/oauth';
import { NotImplementedError } from '../not-implemented';
import type { SheetsClient } from './types';

export class GoogleSheetsClient implements SheetsClient {
  constructor(
    private readonly o: { oauth: GoogleOAuth; usage: UsageRecorder; fetchImpl?: typeof fetch },
  ) {}
  async replaceValues(
    spreadsheetId: string,
    sheetName: string,
    rows: (string | number | null)[][],
  ): Promise<void> {
    throw new NotImplementedError('GoogleSheetsClient.replaceValues');
  }
}
