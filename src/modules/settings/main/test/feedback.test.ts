import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { provideTestHostPorts } from '../../../../core/test/host-mock';
import type { FeedbackInput } from '../../contract';
import { settingsSchema } from '../../data/schema';
import {
  feedbackHistory,
  feedbackImages,
  readFeedbackReply,
  refreshFeedback,
  submitFeedback,
} from '../feedback';

vi.mock('electron', () => ({ app: { isPackaged: true, getVersion: () => '3.4.4' } }));

let database: Database.Database;
const send = vi.fn<typeof fetch>();
beforeEach(() => {
  database = new Database(':memory:');
  for (const table of settingsSchema.tables) database.exec(table);
  provideTestHostPorts({ database: () => database });
  vi.stubGlobal('fetch', send.mockReset());
});
afterEach(() => {
  database.close();
  vi.unstubAllGlobals();
});

const draft: FeedbackInput = {
  receipt: '581addc2-d936-4524-873e-26e6c400ec05',
  type: 'bug',
  contact: 'demo@example.invalid',
  content: '切换周次后课表空白',
  images: [],
};

it('同一回执只保存一条历史，不返回回执或联系方式', async () => {
  send.mockResolvedValueOnce(Response.json({ id: 7 }, { status: 201 }));
  send.mockResolvedValueOnce(Response.json({ id: 7 }, { status: 201 }));
  await submitFeedback(draft);
  await submitFeedback(draft);
  const form = send.mock.calls[0]![1]!.body as FormData;
  expect(JSON.parse(String(form.get('data')))).toMatchObject({
    receipt: draft.receipt,
    content: draft.content,
  });
  expect(feedbackHistory()).toEqual([
    {
      id: 7,
      type: 'bug',
      content: draft.content,
      createdAt: expect.any(Number),
      status: 'pending',
      reply: '',
      replyUpdatedAt: 0,
      replyReadAt: 0,
    },
  ]);
});

it('开始处理和完成时各通知一次，结单后 30 天仍能自动收到补充回复', async () => {
  await refreshFeedback(false);
  expect(send).not.toHaveBeenCalled();
  send.mockResolvedValueOnce(Response.json({ id: 7 }, { status: 201 }));
  await submitFeedback(draft);
  const working = [{ id: 7, status: 'processing' }];
  send.mockResolvedValueOnce(Response.json(working)).mockResolvedValueOnce(Response.json(working));
  expect(await refreshFeedback(false)).toEqual([{ ...working[0], newReply: false }]);
  expect(await refreshFeedback(false)).toEqual([]);
  const done = [{ id: 7, status: 'resolved' }];
  send.mockResolvedValueOnce(Response.json(done)).mockResolvedValueOnce(Response.json(done));
  const results = await Promise.all([refreshFeedback(false), refreshFeedback(true)]);
  expect(results.flat()).toEqual([{ ...done[0], newReply: false }]);
  expect(send.mock.calls[1]![1]!.body).toEqual(JSON.stringify([draft.receipt]));
  const reply = { id: 7, status: 'resolved', reply: '已修复', reply_updated_at: 10 };
  send.mockResolvedValueOnce(Response.json([reply]));
  expect(await refreshFeedback(false)).toEqual([{ ...done[0], newReply: true }]);
  readFeedbackReply({ id: 7, replyUpdatedAt: 10 });
  expect(feedbackHistory()[0]).toMatchObject({ reply: '已修复', replyReadAt: 10 });
  database.prepare('UPDATE feedback_history SET resolved_at = 0').run();
  expect(await refreshFeedback(false)).toEqual([]);
  expect(send).toHaveBeenCalledTimes(6);
  send.mockResolvedValueOnce(
    Response.json([{ ...reply, reply: '修正版本', reply_updated_at: 11 }]),
  );
  expect(await refreshFeedback(true)).toEqual([{ ...done[0], newReply: true }]);
  readFeedbackReply({ id: 7, replyUpdatedAt: 10 });
  expect(feedbackHistory()[0]).toMatchObject({
    reply: '修正版本',
    replyUpdatedAt: 11,
    replyReadAt: 10,
  });
});

it('截图只在读取详情时返回，到期后清理，保留原文', async () => {
  const images = ['data:image/jpeg;base64,/9j/'];
  send.mockResolvedValueOnce(Response.json({ id: 7 }));
  await submitFeedback({ ...draft, images });
  expect(feedbackHistory()[0]).not.toHaveProperty('images');
  expect(feedbackImages(7)).toEqual(images);
  database.prepare('UPDATE feedback_history SET created_at = 0').run();
  expect(feedbackImages(7)).toEqual([]);
  send.mockResolvedValueOnce(Response.json([]));
  await refreshFeedback(false);
  expect(database.prepare('SELECT images, content FROM feedback_history').get()).toEqual({
    images: null,
    content: draft.content,
  });
});

it('老版本已经处理的反馈升级后仍能收到回复', async () => {
  const old = new Database(':memory:');
  try {
    settingsSchema.migrations!['20261215-feedback-history']!(old);
    old
      .prepare("INSERT INTO feedback_history VALUES (1, ?, 'bug', '原文', 'resolved', 1)")
      .run(draft.receipt);
    settingsSchema.migrations!['20261215-feedback-replies']!(old);
    provideTestHostPorts({ database: () => old });
    send.mockResolvedValueOnce(
      Response.json([{ id: 1, status: 'resolved', reply: '收到', reply_updated_at: 2 }]),
    );
    expect(await refreshFeedback(false)).toEqual([{ id: 1, status: 'resolved', newReply: true }]);
    expect(feedbackHistory()[0]).toMatchObject({ content: '原文', reply: '收到' });
  } finally {
    old.close();
  }
});

it('限流不重发，也不把未送达的反馈写进历史', async () => {
  send.mockResolvedValueOnce(
    new Response(null, { status: 429, headers: { 'Retry-After': '120' } }),
  );
  await expect(submitFeedback(draft)).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
  expect(feedbackHistory()).toEqual([]);
});

it('分批刷新失败时不消耗已处理通知', async () => {
  const insert = database.prepare(
    "INSERT INTO feedback_history (id, receipt, type, content, created_at) VALUES (?, ?, 'bug', '反馈', 0)",
  );
  for (let id = 1; id <= 51; id++) insert.run(id, crypto.randomUUID());
  const first = [{ id: 1, status: 'resolved' }];
  send.mockResolvedValueOnce(Response.json(first)).mockRejectedValueOnce(new Error('offline'));
  await expect(refreshFeedback(false)).rejects.toThrow();
  expect(feedbackHistory().every((item) => item.status === 'pending')).toBe(true);
  send.mockResolvedValueOnce(Response.json(first)).mockResolvedValueOnce(Response.json([]));
  expect(await refreshFeedback(false)).toEqual([{ id: 1, status: 'resolved', newReply: false }]);
});
