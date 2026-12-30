import { describe, expect, it } from 'vitest';
import { parseReviewTabId, reviewTabId } from '../review/tab-id';

const sessionId = '0197d5a2-7b1e-7cc2-9f3a-5e6d1c2b3a4d';
const turnId = '0197d5a2-7b1e-7cc2-9f3a-5e6d1c2b3a4e';
const path = 'src/main/agent/session.ts';

describe('reviewTabId / parseReviewTabId', () => {
  it('轮次聚合变体往返无损，按路径打开旧标签时仍兼容', () => {
    const tabId = reviewTabId({ kind: 'turn', sessionId, turnId });
    expect(tabId).toBe(`review:${sessionId}:${turnId}`);
    expect(parseReviewTabId(tabId)).toEqual({ kind: 'turn', sessionId, turnId });

    const windowsPath = 'E:\\Zhixi\\Documents\\Dela\\workspace\\Test\\quicksort.py';
    const legacy = reviewTabId({ kind: 'turn', sessionId, turnId, path: windowsPath });
    expect(parseReviewTabId(legacy)).toEqual({
      kind: 'turn',
      sessionId,
      turnId,
      path: windowsPath,
    });
  });

  it('未提交改动变体往返无损，与轮次变体无歧义', () => {
    const tabId = reviewTabId({ kind: 'uncommitted', sessionId });
    expect(tabId).toBe(`review:${sessionId}:uncommitted`);
    expect(parseReviewTabId(tabId)).toEqual({ kind: 'uncommitted', sessionId });
    expect(parseReviewTabId(reviewTabId({ kind: 'turn', sessionId, turnId, path }))).toEqual({
      kind: 'turn',
      sessionId,
      turnId,
      path,
    });
  });

  it('非法载荷返回 null', () => {
    expect(parseReviewTabId('review:')).toBeNull();
    expect(parseReviewTabId('review:short:path')).toBeNull();
    expect(parseReviewTabId('review:uncommitted')).toBeNull();
    expect(parseReviewTabId(`${sessionId}:${turnId}:${path}`)).toBeNull();
  });
});
