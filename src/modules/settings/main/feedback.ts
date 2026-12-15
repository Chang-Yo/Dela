import { app } from 'electron';
import { z } from 'zod';
import { hostPorts } from '../../../core/ports';
import {
  feedbackStatus,
  screenshotPrefix,
  type FeedbackInput,
  type FeedbackItem,
} from '../contract';

const receiptResponse = z.object({ id: z.int().positive() });
const statusResponse = z.array(receiptResponse.extend({ status: feedbackStatus }));

async function post(path: string, body: FormData | string) {
  const base =
    !app.isPackaged && process.env.DELA_FEEDBACK_LOCAL === '1'
      ? 'http://127.0.0.1:8791'
      : 'https://dela.changyo.me';
  const response = await fetch(base + path, {
    method: 'POST',
    headers: {
      'X-Dela-Feedback': '1',
      ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}),
    },
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
    body,
  }).catch(() => {
    throw new Error('连接失败，请重试。');
  });
  if (response.status === 429) {
    const minutes = Math.ceil(Number(response.headers.get('Retry-After')) / 60) || 1;
    throw new Error(`请在 ${minutes} 分钟后重试。`);
  }
  if (response.status === 422 || response.status === 413) throw new Error('请检查内容和截图。');
  if (!response.ok) throw new Error('服务暂不可用。');
  return response.json();
}

export async function submitFeedback(input: FeedbackInput) {
  const { images, receipt, type, content, contact } = input;
  const form = new FormData();
  form.append(
    'data',
    JSON.stringify({
      receipt,
      type,
      content,
      contact: contact || undefined,
      app_version: app.getVersion(),
      os: process.platform,
    }),
  );
  for (const image of images) {
    const bytes = Buffer.from(image.slice(screenshotPrefix.length), 'base64');
    form.append('image', new Blob([bytes], { type: 'image/jpeg' }), 'screenshot.jpg');
  }
  const { id } = receiptResponse.parse(await post('/api/feedback', form));
  hostPorts()
    .database()
    .prepare(
      `INSERT INTO feedback_history (id, receipt, type, content, created_at)
       VALUES (?, ?, ?, ?, ?) ON CONFLICT(receipt) DO NOTHING`,
    )
    .run(id, receipt, type, content, Date.now());
  return id;
}

export function feedbackHistory() {
  return hostPorts()
    .database()
    .prepare(
      'SELECT id, type, content, status, created_at AS createdAt FROM feedback_history ORDER BY id DESC',
    )
    .all() as FeedbackItem[];
}

export async function refreshFeedback(includeResolved: boolean) {
  type Ticket = { id: number; receipt: string; status: FeedbackItem['status'] };
  const db = hostPorts().database();
  const rows = db
    .prepare(
      "SELECT id, receipt, status FROM feedback_history WHERE ? OR status <> 'resolved' ORDER BY id",
    )
    .all(Number(includeResolved)) as Ticket[];
  const changes: (Ticket & { next: Ticket['status'] })[] = [];
  for (let start = 0; start < rows.length; start += 50) {
    const batch = rows.slice(start, start + 50);
    const statuses = statusResponse.parse(
      await post('/api/feedback/status', JSON.stringify(batch.map((r) => r.receipt))),
    );
    for (const { id, status } of statuses) {
      const ticket = batch.find((row) => row.id === id);
      if (ticket && ticket.status !== status) changes.push({ ...ticket, next: status });
    }
  }
  if (!changes.length) return [];

  // 所有批次成功再写入。并发刷新时，只有实际更新状态的一次会发出通知。
  const update = db.prepare(
    `UPDATE feedback_history SET status = @next
     WHERE id = @id AND receipt = @receipt AND status = @status RETURNING id`,
  );
  return db.transaction(() => {
    const resolved: number[] = [];
    for (const change of changes) {
      if (update.get(change) && change.next === 'resolved') resolved.push(change.id);
    }
    return resolved;
  })();
}
