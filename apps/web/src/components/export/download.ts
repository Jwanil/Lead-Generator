// Shared by the export routes (server only).
const MIME: Record<string, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
  html: 'text/html; charset=utf-8',
  json: 'application/json; charset=utf-8',
  zip: 'application/zip',
};

function mimeForFile(fileName: string): string {
  return MIME[fileName.split('.').pop() ?? ''] ?? 'application/octet-stream';
}

export function downloadResponse(data: Buffer, fileName: string): Response {
  return new Response(new Uint8Array(data), {
    status: 200,
    headers: {
      'Content-Type': mimeForFile(fileName),
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Content-Length': String(data.length),
      'Cache-Control': 'no-store',
    },
  });
}
