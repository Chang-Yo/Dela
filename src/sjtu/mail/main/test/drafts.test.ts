import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { expect, it, vi } from 'vitest';
import { provideTestHostPorts } from '../../../../core/test/host-mock';
import { mailModule } from '../../index';
import { setComposeActive } from '../actions';
import { mailSchema } from '../../data/schema';
import { isPreparedSent, markPreparedSent, openEmailDraft, prepareEmail } from '../drafts';

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() } }));

it('Agent 准备的草稿发出后不能再次打开发送', async () => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  provideTestHostPorts({ database: () => db });

  const { draftId } = prepareEmail({ to: ['a@example.com'], subject: '周报', text: '正文' });
  expect(isPreparedSent(draftId)).toBe(false);
  markPreparedSent(draftId);
  expect(isPreparedSent(draftId)).toBe(true);
  await expect(openEmailDraft(draftId)).rejects.toThrow('已经发送过');
});

it('preserves the draft id and contents when upgrading an old prepared email', () => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  db.prepare('INSERT INTO workspace_settings VALUES (?, ?)').run(
    'email-draft:d1',
    '{"subject":"周报"}',
  );
  mailSchema.migrations!['20261121-rename-prepared-setting']!(db);
  expect(
    db.prepare('SELECT value FROM workspace_settings WHERE key=?').get('mail-prepared:d1'),
  ).toEqual({ value: '{"subject":"周报"}' });
  expect(
    db.prepare('SELECT value FROM workspace_settings WHERE key=?').get('email-draft:d1'),
  ).toBeUndefined();
  db.close();
});

it('写信时接管退出确认，其他情况下交回窗口处理', () => {
  const send = vi.fn();
  provideTestHostPorts({ broadcaster: { send, subscribe: vi.fn() } });
  expect(mailModule.handlePreventUnload!(true)).toBe(false);
  expect(send).not.toHaveBeenCalled();
  setComposeActive(true);
  try {
    expect(mailModule.handlePreventUnload!(false)).toBe(true);
    expect(mailModule.handlePreventUnload!(true)).toBe(true);
    expect(send.mock.calls).toEqual([
      ['mail:requestClose', false],
      ['mail:requestClose', true],
    ]);
  } finally {
    setComposeActive(false);
  }
});
