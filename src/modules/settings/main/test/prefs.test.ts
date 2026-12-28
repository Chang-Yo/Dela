import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

let database: Database.Database;

import { provideTestHostPorts } from '../../../../core/test/host-mock';
import { getAgentInstruction, setAgentInstruction } from '../../../../core/agent/instruction';
import { settingsSchema } from '../../data/schema';
import { settingsContract } from '../../contract';
import {
  getKeybindingOverrides,
  getTaskNotificationPrefs,
  normalizeFontSize,
  savedAgentProxy,
  savedCustomWallpaper,
  savedEditorFontSize,
  savedFontFamily,
  savedFontSize,
  savedWallpaper,
  setWallpaper,
  writeSetting,
} from '../prefs';

provideTestHostPorts({ database: () => database });

function insert(sql: string, ...values: unknown[]) {
  database.prepare(sql).run(...values);
}

beforeEach(() => {
  database = new Database(':memory:');
  database.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
});

afterEach(() => database.close());

it('壁纸只接受内置选项或本地图片，缺失和损坏的设置回退到纯色', () => {
  const input = settingsContract.procedures.setWallpaper.input;
  expect(savedWallpaper()).toBe('plain');
  for (const choice of ['tide', { src: 'data:image/webp;base64,UklGRg==' }]) {
    writeSetting('wallpaper', JSON.stringify(input.parse(choice)));
    expect(savedWallpaper()).toEqual(choice);
  }
  for (const invalid of ['other', { src: 'https://example.org/image.webp' }]) {
    expect(input.safeParse(invalid).success).toBe(false);
    writeSetting('wallpaper', JSON.stringify(invalid));
    expect(savedWallpaper()).toBe('plain');
  }
  writeSetting('wallpaper', '{');
  expect(savedWallpaper()).toBe('plain');
  writeSetting('custom-wallpaper', 'https://example.org/image.webp');
  expect(savedCustomWallpaper()).toBeNull();
});

it('切换内置壁纸保留最近一张自定义图片，兼容旧版正在使用的图片', () => {
  const first = { src: 'data:image/webp;base64,UklGRg==' };
  const replacement = { src: 'data:image/webp;base64,UklGRw==' };
  expect(savedCustomWallpaper()).toBeNull();
  writeSetting('wallpaper', JSON.stringify(first));
  setWallpaper('dusk');
  setWallpaper('plain');
  const saved = database.serialize();
  database.close();
  database = new Database(saved);
  expect(savedWallpaper()).toBe('plain');
  expect(savedCustomWallpaper()).toEqual(first);

  setWallpaper(first);
  expect(savedWallpaper()).toEqual(first);
  setWallpaper(replacement);
  expect(savedCustomWallpaper()).toEqual(replacement);
  setWallpaper('grove');
  expect(savedWallpaper()).toBe('grove');
  expect(savedCustomWallpaper()).toEqual(replacement);
});

describe('font size', () => {
  it('回复字体、代码字体与编辑器字号独立保存，非法配置回退', () => {
    insert("INSERT INTO workspace_settings VALUES ('font-size', '19')");
    expect(savedFontFamily('content-font')).toBe('');
    expect(savedFontFamily('code-font')).toBe('');
    expect(savedEditorFontSize()).toBe(14);
    insert("INSERT INTO workspace_settings VALUES ('code-font', '  JetBrains Mono  ')");
    insert("INSERT INTO workspace_settings VALUES ('content-font', '  思源宋体  ')");
    insert("INSERT INTO workspace_settings VALUES ('editor-font-size', '22')");
    expect(savedFontFamily('content-font')).toBe('思源宋体');
    expect(savedFontFamily('code-font')).toBe('JetBrains Mono');
    expect(savedEditorFontSize()).toBe(22);
    expect(savedFontSize()).toBe(19);
    insert("UPDATE workspace_settings SET value=? WHERE key='content-font'", 'x'.repeat(129));
    expect(savedFontFamily('content-font')).toBe('');
    expect(
      settingsContract.procedures.setContentFont.input.safeParse('x'.repeat(129)).success,
    ).toBe(false);
    insert("UPDATE workspace_settings SET value='broken' WHERE key='editor-font-size'");
    expect(savedEditorFontSize()).toBe(14);
    expect(settingsContract.procedures.setEditorFontSize.input.safeParse(0).success).toBe(false);
  });

  it('rounds and clamps any value into 12–20', () => {
    insert("INSERT INTO workspace_settings VALUES ('font-size', '17')");
    expect(savedFontSize()).toBe(17);
    insert("INSERT OR REPLACE INTO workspace_settings VALUES ('font-size', '9')");
    expect(savedFontSize()).toBe(12);
    insert("INSERT OR REPLACE INTO workspace_settings VALUES ('font-size', '64')");
    expect(savedFontSize()).toBe(20);
    insert("INSERT OR REPLACE INTO workspace_settings VALUES ('font-size', 'broken')");
    expect(savedFontSize()).toBe(16);
    expect(normalizeFontSize(13.4)).toBe(13);
    expect(normalizeFontSize(Number.NaN)).toBe(16);
  });
});

describe('task notification prefs', () => {
  it('falls back to defaults on corrupt stored JSON', () => {
    insert("INSERT INTO workspace_settings VALUES ('task-notifications', 'not-json')");
    expect(getTaskNotificationPrefs()).toEqual({ completed: false, failed: true });
  });

  it('rejects invalid shapes instead of persisting them', () => {
    const input = settingsContract.procedures.setTaskNotifications.input;
    expect(() => input.parse({ completed: 'yes' })).toThrow();
    expect(getTaskNotificationPrefs()).toEqual({ completed: false, failed: true });
  });
});

describe('keybinding overrides', () => {
  it('falls back to empty overrides on corrupt stored JSON', () => {
    insert("INSERT INTO workspace_settings VALUES ('keybindings', 'not-json')");
    expect(getKeybindingOverrides()).toEqual({});
    // 'null' 能通过 JSON.parse 但不是覆盖项对象，读取路径同样不能抛错。
    insert("INSERT OR REPLACE INTO workspace_settings VALUES ('keybindings', 'null')");
    expect(getKeybindingOverrides()).toEqual({});
  });

  it('drops unknown action ids and invalid accelerators inside stored JSON', () => {
    insert(
      `INSERT INTO workspace_settings VALUES ('keybindings', '{"not-an-action":"Mod+K","zoom-in":"Nope","open-settings":"Mod+J","close-tab":null}')`,
    );
    expect(getKeybindingOverrides()).toEqual({ 'open-settings': 'Mod+J', 'close-tab': null });
  });

  it('rejects unknown action ids and invalid accelerators instead of persisting them', () => {
    const input = settingsContract.procedures.setKeybindings.input;
    expect(() => input.parse({ 'not-an-action': 'Mod+K' })).toThrow();
    expect(() => input.parse({ 'zoom-in': 'Nope' })).toThrow();
    expect(getKeybindingOverrides()).toEqual({});
  });
});

it('代理默认关闭，保留手动地址，拒绝夹带凭据、路径或无效端口', () => {
  expect(savedAgentProxy()).toEqual({ mode: 'off', url: '' });
  const input = settingsContract.procedures.setAgentProxy.input;
  const proxy = input.parse({ mode: 'manual', url: ' 127.0.0.1:7890 ' });
  insert("INSERT INTO workspace_settings VALUES ('agent-proxy', ?)", JSON.stringify(proxy));
  expect(savedAgentProxy()).toEqual({ mode: 'manual', url: 'http://127.0.0.1:7890' });
  for (const url of [
    '',
    'invalid',
    'http://proxy:',
    'https://name:password@proxy',
    'http://proxy/path',
    'http://proxy:99999',
    'socks5://proxy',
  ]) {
    expect(input.safeParse({ mode: 'manual', url }).success).toBe(false);
  }
});

describe('agent instruction', () => {
  it('rejects over-long text instead of persisting it', () => {
    expect(() => setAgentInstruction('x'.repeat(2001))).toThrow();
    expect(getAgentInstruction()).toBe('');
  });

  it('falls back to empty on corrupted or over-long stored values', () => {
    insert("INSERT INTO workspace_settings VALUES ('agent-instruction', ?)", 'y'.repeat(2001));
    expect(getAgentInstruction()).toBe('');
  });
});

it('hands a pending installation to the update module with its value intact', () => {
  database
    .prepare('INSERT INTO workspace_settings VALUES (?, ?)')
    .run('pending-install', 'update.zip');
  settingsSchema.migrations!['20261121-move-pending-install']!(database);
  expect(
    database
      .prepare('SELECT value FROM workspace_settings WHERE key=?')
      .get('update-pending-install'),
  ).toEqual({ value: 'update.zip' });
  expect(
    database.prepare('SELECT value FROM workspace_settings WHERE key=?').get('pending-install'),
  ).toBeUndefined();
});
