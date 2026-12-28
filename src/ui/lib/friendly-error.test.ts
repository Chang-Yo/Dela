import { describe, expect, it } from 'vitest';
import { friendlyBrowserError, friendlyError } from './friendly-error';

describe('friendlyBrowserError', () => {
  it('将常见 Chromium ERR_* 映射为中文说明', () => {
    expect(friendlyBrowserError('ERR_NAME_NOT_RESOLVED')).toContain('找不到该网站');
    expect(friendlyBrowserError('ERR_CERT_AUTHORITY_INVALID')).toContain('安全证书异常');
    expect(friendlyBrowserError('ERR_UNKNOWN_FOO')).toBe('无法打开网页（ERR_UNKNOWN_FOO）');
  });
});

describe('friendlyError', () => {
  it('保留已有中文错误，映射常见英文底层报错', () => {
    expect(friendlyError(new Error('保存失败：磁盘已满'))).toBe('保存失败：磁盘已满');
    expect(friendlyError(new Error('connect ECONNREFUSED 127.0.0.1:8080'))).toContain('连接被拒绝');
    expect(friendlyError(new Error('Authentication failed'))).toContain('认证失败');
    expect(friendlyError(new Error('[{"code":"invalid_type"}]'))).toContain('参数格式不正确');
  });
});
