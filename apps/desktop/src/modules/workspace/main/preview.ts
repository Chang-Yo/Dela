import { protocol } from 'electron';
import { createReadStream } from 'node:fs';
import { stat as fileStat } from 'node:fs/promises';

import { Readable } from 'node:stream';
import { previewFileResponse, rangePlan } from '../../document';
export { previewFileResponse };
import { remoteById, remoteDocumentMime, targetOf, withinRemoteRoot } from '../../remotes';
import { readRemoteRange, statRemoteFile } from '@dela-agent/platform/remote/operations';
import { projectLocation, resolveWorkspaceAsset, workspacePreviewPath } from './api';

const previewScheme = 'dela-resource';

type PreviewHost = (request: Request, url: URL) => Promise<Response>;
const previewHosts = new Map<string, PreviewHost>();

export function registerPreviewHost(hostname: string, host: PreviewHost): void {
  previewHosts.set(hostname, host);
}

export function registerPreviewScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: previewScheme,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
      },
    },
  ]);
}
/** 字节由 helper 分块拉，不整篇进内存。 */
const remoteChunkSize = 1024 * 1024;

/** 每次 pull 只向 helper 要一块，PDF 阅读器跳页取消流即停。 */
async function remoteFileResponse(
  remoteId: string,
  path: string,
  request: Request,
): Promise<Response> {
  const target = targetOf(remoteById(remoteId));
  const entry = await statRemoteFile(target, path);
  const size = entry.size ?? 0;
  const plan = rangePlan(request, size, remoteDocumentMime(path));
  if (plan instanceof Response) return plan;
  if (request.method === 'HEAD' || size === 0)
    return new Response(null, { status: plan.status, headers: plan.headers });
  let offset = plan.start;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (offset > plan.end) {
        controller.close();
        return;
      }
      try {
        const chunk = await readRemoteRange(
          target,
          path,
          offset,
          Math.min(remoteChunkSize, plan.end - offset + 1),
        );
        if (!chunk.length) {
          controller.close();
          return;
        }
        offset += chunk.length;
        controller.enqueue(new Uint8Array(chunk));
      } catch (error) {
        controller.error(error);
      }
    },
  });
  return new Response(body as never, { status: plan.status, headers: plan.headers });
}

export function registerPreviewProtocol(): void {
  protocol.handle(previewScheme, async (request) => {
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD')
        return new Response(null, { status: 405 });
      const url = new URL(request.url);
      const host = previewHosts.get(url.hostname);
      if (host) return await host(request, url);
      if (url.hostname === 'remote') {
        const projectId = decodeURIComponent(url.pathname.slice(1));
        const path = url.searchParams.get('path');
        if (!projectId || !path) throw new Error('无效的远端文档地址');
        const location = projectLocation(projectId);
        if (location.kind !== 'remote') throw new Error('项目不是远端项目');
        if (!withinRemoteRoot(location.path, path)) throw new Error('远端路径不在项目根目录内');
        return await remoteFileResponse(location.remoteId, path, request);
      }
      if (url.hostname === 'note-asset') {
        const id = url.searchParams.get('id');
        const ref = decodeURIComponent(url.pathname.slice(1));
        if (!id || !ref) throw new Error('无效的图片地址');
        const { path, mime, remoteId } = resolveWorkspaceAsset(id, ref);
        if (remoteId) return await remoteFileResponse(remoteId, path, request);
        const info = await fileStat(path);
        if (!info.isFile()) throw new Error('图片文件不存在');
        const headers = new Headers({
          'content-type': mime,
          'content-length': String(info.size),
          'cache-control': 'no-cache',
          'x-content-type-options': 'nosniff',
        });
        const body =
          request.method === 'HEAD' || info.size === 0
            ? null
            : (Readable.toWeb(createReadStream(path)) as never);
        return new Response(body, { status: 200, headers });
      }
      const id = decodeURIComponent(url.pathname.slice(1));
      if (url.hostname !== 'workspace' || !id) throw new Error('无效的文档地址');
      return await previewFileResponse(workspacePreviewPath(id), request);
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}
