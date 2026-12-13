export interface SheetsClient {
  replaceValues(
    spreadsheetId: string,
    sheetName: string,
    rows: (string | number | null)[][],
  ): Promise<void>;
}
