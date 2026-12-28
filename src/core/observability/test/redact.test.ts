import { describe, expect, it } from 'vitest';
import {
  clip,
  errorCode,
  protectCredentialValue,
  protectSecret,
  Redactor,
  REDACTED,
  safeUrlHost,
} from '../redact';

describe('Redactor', () => {
  it('redacts common secret tokens, headers, URLs, query params, and PEM keys', () => {
    const redactor = new Redactor({ home: 'C:\\Users\\alice' });
    const samples = [
      'Authorization: Bearer sk-1234567890abcdef',
      'Basic dXNlcjpwYXNzd29yZDEyMzQ=',
      'token=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sigvalue',
      'ghp_1234567890abcdef1234567890',
      'https://alice:hunter2@example.com/repo',
      'https://api.example.com/search?q=hi&key=secretvalue&x-amz-signature=abcdef',
      'x-subscription-token: my-brave-key',
      '-----BEGIN RSA PRIVATE KEY-----\nMIIE...\n-----END RSA PRIVATE KEY-----',
      'api_key="supersecretkey123"',
    ];
    for (const sample of samples) {
      const output = redactor.text(sample);
      expect(output).toContain(REDACTED);
    }
    expect(redactor.text('https://alice:hunter2@example.com/repo')).not.toContain('hunter2');
    expect(redactor.text('C:\\Users\\alice\\.dela\\config.json')).toBe('~\\.dela\\config.json');
    expect(redactor.text('/Users/alice/.dela/config.json')).not.toContain('alice');
  });

  it('redacts runtime protected secrets including JSON credential objects', () => {
    protectSecret('runtime-secret-xyz987');
    protectCredentialValue(JSON.stringify({ accessToken: 'oauth-token-11223344', name: 'demo' }));
    const redactor = new Redactor();
    expect(redactor.text('failed with runtime-secret-xyz987')).toBe(`failed with ${REDACTED}`);
    expect(redactor.text('header oauth-token-11223344')).toBe(`header ${REDACTED}`);
  });

  it('redacts secret keys and omits content keys while handling circular values', () => {
    const redactor = new Redactor();
    const cyclic: Record<string, unknown> = {
      ok: true,
      apiKey: 'secret-value',
      headers: { authorization: 'Bearer abc' },
      prompt: 'private user prompt',
      command: 'echo hello',
      nested: { count: 3, password: 'pw' },
    };
    cyclic.self = cyclic;
    const result = redactor.value(cyclic) as Record<string, unknown>;
    expect(result.ok).toBe(true);
    expect(result.apiKey).toBe(REDACTED);
    expect(result.headers).toBe(REDACTED);
    expect(result.prompt).toBe('[omitted 19]');
    expect(result.command).toBe('[omitted 10]');
    expect(result.nested).toEqual({ count: 3, password: REDACTED });
    expect(result.self).toBe('[circular]');
  });

  it('serializes Error objects with code, status, stack, and nested cause', () => {
    const cause = Object.assign(new Error('conn refused'), { code: 'ECONNREFUSED' });
    const err = Object.assign(new Error('request failed with sk-abcdef1234567890'), {
      status: 502,
      cause,
    });
    const redactor = new Redactor();
    const serialized = redactor.failure(err);
    expect(serialized.name).toBe('Error');
    expect(serialized.message).toBe(`request failed with ${REDACTED}`);
    expect(serialized.status).toBe(502);
    expect((serialized.cause as Record<string, unknown>).code).toBe('ECONNREFUSED');
    expect(typeof serialized.stack).toBe('string');
  });
});

describe('helpers', () => {
  it('clips strings without splitting UTF-16 surrogate pairs', () => {
    expect(clip('ab😀cd', 3)).toBe('ab…[+4]');
    expect(clip('hello', 10)).toBe('hello');
  });

  it('extracts SQLite, Node, and Error codes safely', () => {
    expect(errorCode({ errcode: 5 })).toBe('SQLITE_BUSY');
    expect(errorCode({ code: 'ENOENT' })).toBe('ENOENT');
    expect(errorCode(new TypeError('bad'))).toBe('TypeError');
    expect(errorCode('raw')).toBe('UNKNOWN');
  });

  it('extracts only the host from URLs', () => {
    expect(safeUrlHost('https://user:pass@api.example.com:8443/v1?key=abc')).toBe(
      'api.example.com:8443',
    );
    expect(safeUrlHost('not a url')).toBe('invalid-url');
  });
});
