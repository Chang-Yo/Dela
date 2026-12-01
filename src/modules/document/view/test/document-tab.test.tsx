// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseDocumentTabId, type DocumentTarget } from '../tab-id';

describe('parseDocumentTabId', () => {
  it('工作区条目：document:{entryId}', () => {
    expect(
      parseDocumentTabId('document:00000000-0000-4000-8000-000000000002'),
    ).toEqual<DocumentTarget>({ entryId: '00000000-0000-4000-8000-000000000002' });
  });

  it('@ 引用型资料：document:source:{原 documentKey} 保留原 key 全文', () => {
    expect(parseDocumentTabId('document:source:file:123')).toEqual<DocumentTarget>({
      sourceId: 'file:123',
    });
    expect(parseDocumentTabId('document:source:shuiyuan-topic:456')).toEqual<DocumentTarget>({
      sourceId: 'shuiyuan-topic:456',
    });
  });

  it('空载荷返回 null', () => {
    expect(parseDocumentTabId('document:')).toBeNull();
    expect(parseDocumentTabId('document:source:')).toBeNull();
  });

  it('其他标签 kind 返回 null', () => {
    expect(parseDocumentTabId('chat:abc')).toBeNull();
    expect(parseDocumentTabId('review:abc')).toBeNull();
  });
});
