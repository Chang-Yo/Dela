import { createReadStream } from 'node:fs';
import { stat as fileStat } from 'node:fs/promises';
import { extname } from 'node:path';
import { Readable } from 'node:stream';
import { officeZipMime } from './parse';
import { imageMimeOf } from '@dela-agent/platform/protocol/files';
const previewContentType = (): Record<string, string> => ({
  '.pdf': 'application/pdf',
  '.docx': officeZipMime.docx,
  '.xlsx': officeZipMime.xlsx,
  '.pptx': officeZipMime.pptx,
});

export function rangePlan(
  request: Request,
  size: number,
  contentType: string,
): { headers: Headers; start: number; end: number; status: number } | Response {
  const headers = documentHeaders(request, contentType);
  const range = rangeOf(request.headers.get('range'), size);
  if (!range) {
    headers.set('content-range', `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  if (range.status === 206)
    headers.set('content-range', `bytes ${range.start}-${range.end}/${size}`);
  headers.set('content-length', String(size ? range.end - range.start + 1 : 0));
  return { headers, start: range.start, end: range.end, status: range.status };
}

export async function previewFileResponse(path: string, request: Request): Promise<Response> {
  const size = (await fileStat(path)).size;
  const contentType =
    previewContentType()[extname(path).toLowerCase()] ??
    imageMimeOf(path) ??
    'application/octet-stream';
  const plan = rangePlan(request, size, contentType);
  if (plan instanceof Response) return plan;
  const body =
    request.method === 'HEAD' || size === 0
      ? null
      : (Readable.toWeb(createReadStream(path, { start: plan.start, end: plan.end })) as never);
  return new Response(body, { status: plan.status, headers: plan.headers });
}

function documentHeaders(request: Request, contentType: string): Headers {
  return new Headers({
    'accept-ranges': 'bytes',
    'access-control-allow-origin':
      request.headers.get('origin') === 'http://127.0.0.1:5173' ? 'http://127.0.0.1:5173' : 'null',
    'access-control-expose-headers': 'Accept-Ranges, Content-Length, Content-Range',
    'content-disposition': 'inline',
    'content-type': contentType,
    'x-content-type-options': 'nosniff',
  });
}

function rangeOf(
  header: string | null,
  size: number,
): { start: number; end: number; status: number } | null {
  const end = Math.max(0, size - 1);
  if (!header) return { start: 0, end, status: 200 };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  let start: number;
  let last: number;
  if (match[1]) {
    start = Number(match[1]);
    last = match[2] ? Math.min(Number(match[2]), end) : end;
  } else {
    start = Math.max(0, end + 1 - Number(match[2]));
    last = end;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(last) || start > last || start >= size)
    return null;
  return { start, end: last, status: 206 };
}
