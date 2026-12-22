import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import type { ActiveApp } from '@dela-agent/app-host';
import { emit } from '@dela-agent/platform/ports';
import { appsContract, type AppPage } from '../contract';

const types = new Map(
  Object.entries({
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
    '.woff2': 'font/woff2',
  }),
);
const origin = 'dela-resource://apps';
export type Media = (request: Request) => Promise<Response>;
export class Page {
  readonly token = randomUUID();
  readonly lifetime = new AbortController();
  readonly media = new Map<string, Media>();
  constructor(
    readonly app: ActiveApp,
    readonly entry: string,
    readonly params: unknown,
  ) {}

  get url() {
    return origin + '/' + this.token + '/';
  }
  info(): AppPage {
    const { id, manifest, grants } = this.app;
    return {
      app: { id, name: manifest.name, version: manifest.version, permissions: grants },
      url: this.url + this.entry,
      params: this.params,
      token: this.token,
    };
  }

  publish(topic: string, value: unknown) {
    if (!this.lifetime.signal.aborted)
      emit(appsContract, 'pageEvent', { token: this.token, topic, value });
  }

  issue(read: Media) {
    this.lifetime.signal.throwIfAborted();
    const url = this.url + 'media/' + randomUUID();
    this.media.set(url, read);
    return url;
  }

  async serve(request: Request, url: URL) {
    if (
      !['GET', 'HEAD'].includes(request.method) ||
      !url.href.startsWith(this.url) ||
      this.lifetime.signal.aborted ||
      this.app.signal.aborted
    )
      return new Response(null, { status: 404 });
    const media = this.media.get(url.href);
    if (media) {
      const signal = AbortSignal.any([this.lifetime.signal, request.signal, this.app.signal]);
      const response = await media(
        new Request(request.url, { signal, method: request.method, headers: request.headers }),
      );
      if (signal.aborted) {
        await response.body?.cancel();
        return new Response(null, { status: 410 });
      }
      return response;
    }
    const name = url.pathname.slice(this.token.length + 2);
    const mime = types.get(extname(name));
    if (
      !mime ||
      !this.app.files.has(name) ||
      (!name.startsWith('dist/') && !name.startsWith('assets/')) ||
      (name.endsWith('.html') && name !== this.entry)
    )
      return new Response(null, { status: 404 });
    const file = await readFile(join(this.app.directory, name));
    const src = this.url;
    return new Response(new Uint8Array(file), {
      headers: {
        'Content-Type': mime,
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': `default-src 'none'; script-src ${src}; style-src ${src} 'unsafe-inline'; img-src ${src} data:; media-src ${src}; font-src ${src}; form-action 'none'; base-uri 'none'; object-src 'none'; sandbox allow-scripts`,
      },
    });
  }

  close() {
    this.lifetime.abort();
    this.media.clear();
  }
}
