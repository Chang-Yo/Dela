import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, it, onTestFinished } from 'vitest';
import { listSkills, registerAppSkill } from '@dela-agent/harness/skills';
import { provideTestHostPorts } from '@dela-agent/harness/testing';
import { inactiveSkill } from '../inactive-skill';

// 保留旧版原文样本，验证发现与去重的真实顺序。
const original = `---
name: curriculum
description: 课表：查询从教学信息服务网同步的课程安排
---

# 课表

课表读取本地缓存（由用户在课表页面同步，agent 不联网），只含学校的课程。

## 命令（Bash 内 dela）

- \`dela query_schedule\`：按周/日期查课程（只读本地缓存）

## 指引

- 课表按学期组织；缺周次或学期日期时不要猜测日期，先问用户
- coverage 提示学期尚未同步时，提示用户到课表页面点击同步
- 个人安排、作业 DDL 与考试不在课表里：用 todo 的 \`save_todo\` 记录，\`query_todos\` 查询
- 通用：\`dela help\` 查看全部命令与参数；不确定就先 help，不要猜测
`;

function fixture() {
  const root = mkdtempDisposableSync(join(tmpdir(), 'Dela skill-'));
  const home = root.path;
  const file = join(home, '.dela', 'skills', 'curriculum', 'SKILL.md');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, original);
  onTestFinished(() => root.remove());
  return { home, file };
}

it('仅停用原路径下未更改的原版说明，保留用户编辑及另存副本', () => {
  const { home, file } = fixture();
  expect(inactiveSkill(file, home, [])).toBe(true);
  expect(inactiveSkill(file, home, ['curriculum'])).toBe(false);
  writeFileSync(file, original.replaceAll('\n', '\r\n'));
  expect(inactiveSkill(file, home, [])).toBe(true);
  writeFileSync(file, original + '个人补充');
  expect(inactiveSkill(file, home, [])).toBe(false);
  for (const copy of [
    join(home, '.agents', 'skills', 'curriculum', 'SKILL.md'),
    join(home, '.dela', 'skills', 'mine', 'SKILL.md'),
  ]) {
    mkdirSync(dirname(copy), { recursive: true });
    writeFileSync(copy, original);
    expect(inactiveSkill(copy, home, [])).toBe(false);
  }
});

it('旧版说明不会优先占用新应用的技能名，停用应用后原文件仍保留但不会恢复发现', async () => {
  const { home, file } = fixture();
  const db = new Database(':memory:');
  db.exec('CREATE TABLE workspace_settings (key TEXT PRIMARY KEY,value TEXT NOT NULL)');
  const controller = new AbortController();
  onTestFinished(() => {
    controller.abort();
    db.close();
    provideTestHostPorts({});
  });
  provideTestHostPorts({
    database: () => db,
    paths: { userData: () => home, home: () => home },
    inactiveSkill: (path) => inactiveSkill(path, home, []),
  });
  const dir = join(home, 'apps', 'demo', 'skills', 'curriculum');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'SKILL.md'),
    '---\nname: curriculum\ndescription: Application skill\n---\n',
  );
  expect(await listSkills()).toEqual([]);
  registerAppSkill(dir, controller.signal, { id: 'demo', label: 'Demo' });
  expect(await listSkills()).toMatchObject([{ name: 'curriculum', origin: 'app' }]);
  controller.abort();
  expect(await listSkills()).toEqual([]);
  expect(readFileSync(file, 'utf8')).toBe(original);
  writeFileSync(file, original + '个人补充');
  expect(await listSkills()).toMatchObject([{ name: 'curriculum', origin: 'user' }]);
});
