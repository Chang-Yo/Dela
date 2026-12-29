import { homedir } from 'node:os';

export const REDACTED = '[redacted]';

export interface RedactionLimits {
  depth: number;
  items: number;
  keys: number;
  text: number;
}

const defaultLimits: RedactionLimits = { depth: 6, items: 50, keys: 64, text: 2048 };

const secretKeys = new Set([
  'authorization',
  'proxyauthorization',
  'auth',
  'cookie',
  'setcookie',
  'password',
  'passwd',
  'passphrase',
  'pwd',
  'secret',
  'token',
  'apikey',
  'credential',
  'credentials',
  'privatekey',
  'secretkey',
  'accesskey',
  'accesskeyid',
  'sessionkey',
  'signature',
  'headers',
  'env',
]);

const secretSuffixes = [
  'password',
  'passphrase',
  'secret',
  'apikey',
  'token',
  'credential',
  'credentials',
  'privatekey',
  'secretkey',
  'accesskey',
  'authorization',
  'cookie',
];

const contentKeys = new Set([
  'prompt',
  'systemprompt',
  'content',
  'body',
  'requestbody',
  'responsebody',
  'messages',
  'history',
  'arguments',
  'args',
  'toolinput',
  'tooloutput',
  'stdout',
  'stderr',
  'command',
  'summary',
  'thinking',
]);

const normalizedKey = (key: string) => key.toLowerCase().replace(/[^a-z\d]/g, '');

export function isSecretKey(key: string): boolean {
  const name = normalizedKey(key);
  return secretKeys.has(name) || secretSuffixes.some((suffix) => name.endsWith(suffix));
}

export function isContentKey(key: string): boolean {
  return contentKeys.has(normalizedKey(key));
}

type Replacement = string | ((...parts: string[]) => string);

const placeholders = new Set(['null', 'undefined', 'true', 'false', REDACTED]);

const textRules: readonly (readonly [RegExp, Replacement])[] = [
  [
    /-----BEGIN [A-Z\d ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z\d ]{0,40}PRIVATE KEY-----|$)/g,
    REDACTED,
  ],
  [
    /\b((?:proxy-)?authorization|(?:set-)?cookie|x-api-key|x-subscription-token)(["']?\s{0,4}[:=]\s{0,4}["']?)[^\r\n"']{1,4096}/gi,
    (_match, name, separator) => `${name}${separator}${REDACTED}`,
  ],
  [/\bBearer:?\s{1,4}[\w.~+/=-]{6,}/gi, `Bearer ${REDACTED}`],
  [/\bBasic\s{1,4}[A-Za-z\d+/]{16,}={0,2}/g, `Basic ${REDACTED}`],
  [/\beyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]{0,2048})?/g, REDACTED],
  [/\b(?:sk|pk|rk|ak)[-_][\w-]{12,}/g, REDACTED],
  [
    /\b(?:gh[opsur]_|github_pat_|glpat-|npm_|hf_|gsk_|dop_v1_|xai-|pplx-|nvapi-|tvly-|r8_|fw_|whsec_|AQ\.)[\w-]{16,}/g,
    REDACTED,
  ],
  [/\b[\da-f]{32}\.[A-Za-z\d]{12,}/g, REDACTED],
  [/\bxox[a-z]-[\w-]{10,}/g, REDACTED],
  [/\b(?:AKIA|ASIA|LTAI|AKID)[A-Za-z\d]{12,}/g, REDACTED],
  [/\b(?:AIza|ya29\.)[\w-]{20,}/g, REDACTED],
  [
    /\b([a-z][a-z\d+.-]{0,20}:\/\/)[^\s/@"'<>]{1,512}@/gi,
    (_match, scheme) => `${scheme}${REDACTED}@`,
  ],
  [
    /([?&](?:key|token|sig|code|auth|sign|ticket|x-amz-[\w-]{1,40})=)([^\s&"'#<>]{1,4096})/gi,
    (_match, name) => `${name}${REDACTED}`,
  ],
  [
    /([\w-]{0,40}(?:token|secret|password|passwd|passphrase|api[ _-]?key|access[_-]?key|private[_-]?key|credential))(\\{0,3}["']?\s{0,4}[=:]\s{0,4}\\{0,3}["']?)([^\s&"',;)}\]]{1,4096})/gi,
    (match, name, separator, value) =>
      placeholders.has(value.toLowerCase()) ? match : `${name}${separator}${REDACTED}`,
  ],
  [
    /(?<![\w.])(?:[A-Za-z]:)?(?:\\{1,2}|\/)(?:Users|home)(?:\\{1,2}|\/)(?!Public\b|Shared\b)[^\\/\s"'`<>|:*?]{1,128}/gi,
    '~',
  ],
];

const maxProtected = 256;
let protectedValues: string[] = [];

export function protectSecret(secret: string): void {
  const value = secret.trim();
  if (value.length < 6) return;
  if (protectedValues.includes(value)) return;
  protectedValues = [value, ...protectedValues.slice(0, maxProtected - 1)];
}

function collectSecrets(value: unknown, secret: boolean, depth: number): void {
  if (typeof value === 'string') {
    const token = value.slice(value.lastIndexOf(' ') + 1).trim();
    if (secret && token.length >= 8 && !/^[a-z]+(?:[-_][a-z]+)*$/.test(token)) protectSecret(token);
  } else if (value !== null && typeof value === 'object' && depth < defaultLimits.depth) {
    for (const [key, item] of Object.entries(value))
      collectSecrets(item, secret || key === 'key' || isSecretKey(key), depth + 1);
  }
}

export function protectCredentialValue(plaintext: string): void {
  const trimmed = plaintext.trim();
  if (!trimmed) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    protectSecret(trimmed);
    return;
  }
  if (typeof parsed === 'string') protectSecret(parsed);
  else collectSecrets(parsed, false, 0);
}

function escapeExpression(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function homeExpression(home: string): RegExp | undefined {
  const parts = home.split(/[\\/]+/).filter(Boolean);
  if (parts.length < 2) return undefined;
  const lead = /^[\\/]/.test(home) ? '(?:\\\\{1,2}|/)' : '';
  return new RegExp(
    lead +
      parts
        .map(
          (part) => `(?:${escapeExpression(part)}|${escapeExpression(encodeURIComponent(part))})`,
        )
        .join('(?:\\\\{1,2}|/)') +
      '(?![\\w.-])',
    'gi',
  );
}

export function clip(text: string, limit: number): string {
  if (text.length <= limit) return text;
  let end = limit;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end--;
  return `${text.slice(0, end)}…[+${text.length - end}]`;
}

export function safeUrlHost(raw: string): string {
  try {
    return new URL(raw).host || 'invalid-url';
  } catch {
    return 'invalid-url';
  }
}

function errorField(error: Error, key: string): unknown {
  try {
    return Reflect.get(error, key);
  } catch {
    return '[unreadable]';
  }
}

const sqliteCodes: Record<number, string> = {
  1: 'SQLITE_ERROR',
  5: 'SQLITE_BUSY',
  6: 'SQLITE_LOCKED',
  8: 'SQLITE_READONLY',
  10: 'SQLITE_IOERR',
  11: 'SQLITE_CORRUPT',
  13: 'SQLITE_FULL',
  14: 'SQLITE_CANTOPEN',
  19: 'SQLITE_CONSTRAINT',
  787: 'SQLITE_CONSTRAINT_FOREIGNKEY',
};

function sqliteCode(value: number): string {
  return sqliteCodes[value] ?? sqliteCodes[value & 0xff] ?? 'SQLITE_ERROR';
}

export function errorCode(error: unknown): string {
  try {
    if (error && typeof error === 'object') {
      if ('errcode' in error && typeof error.errcode === 'number') return sqliteCode(error.errcode);
      if (
        'code' in error &&
        typeof error.code === 'string' &&
        /^[A-Z][A-Z\d_]{1,63}$/.test(error.code)
      )
        return error.code;
    }
    const name: unknown = error instanceof Error ? error.name : undefined;
    return typeof name === 'string' && /^[A-Za-z]{1,40}$/.test(name) ? name : 'UNKNOWN';
  } catch {
    return 'UNKNOWN';
  }
}

export class Redactor {
  private readonly home: RegExp | undefined;
  private readonly limits: RedactionLimits;

  constructor(options: { home?: string; limits?: Partial<RedactionLimits> } = {}) {
    this.home = homeExpression(options.home ?? homedir());
    this.limits = { ...defaultLimits, ...options.limits };
  }

  text(input: string, limit = this.limits.text): string {
    const bounded = input.length > limit * 4 ? clip(input, limit * 4) : input;
    let output = bounded;
    for (const secret of protectedValues) output = output.replaceAll(secret, REDACTED);
    if (this.home) output = output.replace(this.home, '~');
    for (const [pattern, replacement] of textRules) {
      output =
        typeof replacement === 'string'
          ? output.replace(pattern, replacement)
          : output.replace(pattern, (...parts: unknown[]) =>
              replacement(...parts.map((part) => (typeof part === 'string' ? part : ''))),
            );
    }
    return clip(output, limit);
  }

  value(input: unknown): unknown {
    return this.visit(input, 0, new Set());
  }

  failure(error: unknown): Record<string, unknown> {
    if (error instanceof Error) return this.error(error);
    return typeof error === 'string'
      ? { name: 'string', message: this.text(error, 1024) }
      : { name: error === null ? 'null' : typeof error, value: this.value(error) };
  }

  error(error: Error, depth = 0, seen = new Set<object>()): Record<string, unknown> {
    const read = (key: string) => errorField(error, key);
    const label = (value: unknown, limit: number) =>
      this.text(typeof value === 'string' ? value : `[${typeof value}]`, limit);
    const code = read('code');
    const status = read('status') ?? read('statusCode');
    const stack = read('stack');
    const cause = read('cause');
    return {
      name: label(read('name'), 128),
      message: label(read('message'), 1024),
      ...((typeof code === 'string' || typeof code === 'number') && {
        code: typeof code === 'string' ? this.text(code, 64) : code,
      }),
      ...(typeof status === 'number' && Number.isFinite(status) && { status }),
      ...(typeof stack === 'string' && stack && { stack: this.text(stack, 8192) }),
      ...(cause !== undefined &&
        depth < this.limits.depth && { cause: this.visit(cause, depth + 1, seen) }),
    };
  }

  private visit(input: unknown, depth: number, seen: Set<object>): unknown {
    switch (typeof input) {
      case 'string':
        return this.text(input);
      case 'number':
        return Number.isFinite(input) ? input : String(input);
      case 'boolean':
        return input;
      case 'bigint':
        return input.toString();
    }
    if (input === null) return null;
    if (typeof input !== 'object') return undefined;
    if (seen.has(input)) return '[circular]';
    if (depth >= this.limits.depth) return '[truncated]';
    seen.add(input);
    try {
      return this.object(input, depth, seen);
    } finally {
      seen.delete(input);
    }
  }

  private object(input: object, depth: number, seen: Set<object>): unknown {
    if (input instanceof Error) return this.error(input, depth, seen);
    if (input instanceof Date)
      return Number.isNaN(input.getTime()) ? '[invalid date]' : input.toISOString();
    if (ArrayBuffer.isView(input) || input instanceof ArrayBuffer)
      return `[binary ${input.byteLength}]`;
    if (input instanceof Map) return `[map ${input.size}]`;
    if (input instanceof Set) return `[set ${input.size}]`;
    if (Array.isArray(input)) {
      const items = input.slice(0, this.limits.items).map((item) => {
        const next = this.visit(item, depth + 1, seen);
        return next === undefined ? null : next;
      });
      if (input.length > items.length) items.push(`[+${input.length - items.length}]`);
      return items;
    }
    const output: Record<string, unknown> = {};
    const keys = Object.keys(input);
    for (const key of keys.slice(0, this.limits.keys)) {
      const name = this.text(key, 128);
      let value: unknown;
      try {
        value = Reflect.get(input, key);
      } catch {
        output[name] = '[unreadable]';
        continue;
      }
      if (value === undefined) continue;
      if (value === null) {
        output[name] = null;
        continue;
      }
      if (isSecretKey(key) && typeof value !== 'boolean') {
        output[name] = REDACTED;
        continue;
      }
      if (isContentKey(key) && typeof value !== 'number' && typeof value !== 'boolean') {
        output[name] = typeof value === 'string' ? `[omitted ${value.length}]` : '[omitted]';
        continue;
      }
      const next = this.visit(value, depth + 1, seen);
      if (next !== undefined) output[name] = next;
    }
    if (keys.length > this.limits.keys) output['…'] = `[+${keys.length - this.limits.keys}]`;
    return output;
  }
}
