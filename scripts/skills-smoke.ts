import { registerTaskSource, tasksModule, notifyTaskSourceChange } from '../src/modules/tasks';
import { messagesModule } from '../src/modules/messages';
import { workspaceModule } from '../src/modules/workspace';
import { Entry } from '@napi-rs/keyring';
import { createHash } from 'node:crypto';
import { app } from 'electron';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { provideHostPorts } from '@dela-agent/platform/ports';
import {
  readConfigFile,
  readServiceEntry,
  updateServices,
} from '@dela-agent/platform/config-files';
import { electronPorts } from '../src/app/main/host-electron';
import { openDatabase, closeDatabase } from '@dela-agent/harness/database';
import {
  readCredential,
  writeCredential,
  migrateCredential,
} from '@dela-agent/platform/data/credentials';
import { modules } from '../src/app/modules';
import { locateBash } from '../src/modules/terminal';
import { ensureBuiltinSkills, builtinSkillsDirectory } from '@dela-agent/harness/skills';

const profile = mkdtempSync(join(tmpdir(), 'dela-skills-中文-'));
app.setPath('userData', profile);
app.setPath('documents', profile);
app.setPath('home', profile);

async function main() {
  await app.whenReady();
  const executable = process.env.PACKAGED_EXECUTABLE
    ? resolve(process.env.PACKAGED_EXECUTABLE)
    : process.execPath;
  const bundle = process.env.PACKAGED_EXECUTABLE
    ? join(
        dirname(executable),
        process.platform === 'darwin' ? '../Resources/app.asar' : 'resources/app.asar',
      )
    : resolve('.');
  provideHostPorts({
    ...electronPorts,
    paths: {
      ...electronPorts.paths,
      home: () => profile,
      bundled: (name) =>
        name === 'skills' ? join(bundle, 'out/skills') : electronPorts.paths.bundled(name),
    },
  });
  const todoModule = modules.find((module) => module.id === 'todo-extension');
  assert.ok(todoModule?.ipc);
  const state = () =>
    todoModule.ipc!.call('state', undefined) as { items: { id: string; title: string }[] };

  const database = openDatabase([workspaceModule, tasksModule, todoModule, messagesModule]);
  todoModule.register?.();
  ensureBuiltinSkills();
  assert.ok(existsSync(join(builtinSkillsDirectory(), 'todo', 'SKILL.md')));
  assert.ok(
    !modules.some((m) =>
      [
        'canvas',
        'campus',
        'jcourse',
        'shuiyuan',
        'timetable',
        'academics',
        'jwc',
        'pan',
        'mail',
      ].includes(m.id),
    ),
  );
  assert.deepEqual(
    database
      .prepare(
        "SELECT name FROM sqlite_master WHERE name GLOB 'canvas_*' OR name GLOB 'mail_*' OR name GLOB 'timetable_*'",
      )
      .all(),
    [],
  );
  const token = 'fake-app-smoke-token';
  electronPorts.secrets.write('app-smoke-token', token);
  migrateCredential('app-smoke-token');
  assert.equal(readCredential('app-smoke-token'), token);
  assert.equal(electronPorts.secrets.read('app-smoke-token'), null);
  const service = { baseUrl: 'https://example.invalid', apiKey: 'fake-api-key' };
  updateServices('providers', (entries) => {
    entries.smoke = service;
  });
  const providers = readConfigFile('config.json').providers as Record<string, unknown>;
  assert.ok(!JSON.stringify(providers).includes('fake-api-key'));
  assert.equal(
    (readServiceEntry('providers', 'smoke', providers.smoke) as typeof service).apiKey,
    'fake-api-key',
  );
  updateServices('providers', (entries) => {
    delete entries.smoke;
  });
  assert.equal(readServiceEntry('providers', 'smoke', providers.smoke), undefined);
  const run = (operation: string, input = {}, skill = 'todo', stdin = false) => {
    const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
    const launch = join(profile, 'launch.sh');
    const inputFile = join(profile, '参数.json');
    if (stdin) writeFileSync(inputFile, JSON.stringify(input));
    const args = stdin
      ? `- < ${quote(inputFile.replaceAll('\\', '/'))}`
      : quote(JSON.stringify(input));
    const script = join(builtinSkillsDirectory(), skill, 'scripts/run.cjs');
    writeFileSync(
      launch,
      `ELECTRON_RUN_AS_NODE=1 ${quote(executable.replaceAll('\\', '/'))} ${quote(script.replaceAll('\\', '/'))} ${quote(operation)} ${args}`,
    );
    const result = spawnSync(
      locateBash(),
      ['--noprofile', '--norc', launch.replaceAll('\\', '/')],
      {
        encoding: 'utf8',
        timeout: 15000,
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1',
          DELA_USER_DATA: profile,
          DELA_STORAGE: profile,
          NODE_PATH: join(bundle, 'node_modules'),
        },
      },
    );
    assert.equal(result.status, 0, result.stderr || result.error?.message);

    for (const secret of [token, 'fake-api-key']) assert.ok(!result.stdout.includes(secret));
    const payload = JSON.parse(result.stdout);
    return operation === 'help' ? payload : payload.result;
  };
  const large = 'cookie'.repeat(5000);
  writeCredential('large-test', large);
  assert.equal(readCredential('large-test'), large);

  assert.ok(run('help').length > 0);
  const lifetime = new AbortController();
  registerTaskSource(
    {
      id: 'app-smoke',
      label: '练习',
      owner: () => (lifetime.signal.aborted ? null : 'smoke-owner'),
      groups: async () => [{ id: 'demo', label: '练习组' }],
      tasks: async () => [
        {
          title: '脚本作业',
          externalId: 'task-1',
          status: 'open',
          time: null,
          createdAt: new Date().toISOString(),
          completedAt: null,
        },
      ],
    },
    lifetime.signal,
  );
  notifyTaskSourceChange(false);
  await todoModule.ipc!.call('refresh', undefined);
  assert.equal(state().items[0]?.title, '脚本作业');
  assert.equal(run('query_todos', {}, 'todo').items[0].title, '脚本作业');
  const saved = run('save_todo', { title: '中文 "JSON" \'quoted\' 待办' }, 'todo');
  const personal = saved.items.find((item: { source: string }) => item.source === 'personal');
  assert.equal(state().items.find((item) => item.id === personal.id)?.title, personal.title);
  assert.equal(run('remove_todo', { id: personal.id }, 'todo').items.length, 1);

  lifetime.abort();
  assert.equal(run('query_todos').total, 0);
  const longBody = '中文正文 "quoted"'.repeat(20);
  const savedViaInput = run('save_todo', { title: '文件输入', notes: longBody }, 'todo', true);
  assert.equal(savedViaInput.items[0].title, '文件输入');
  assert.equal(run('query_todos', { query: '文件输入' }).total, 1);
  assert.equal(run('remove_todo', { id: savedViaInput.items[0].id }).items.length, 0);
  console.log(
    'PASS: isolated Bash skill, protected credentials, task sync, stdin and source removal',
  );
}

void main()
  .then(
    () => 0,
    (error: unknown) => {
      console.error(error);
      return 1;
    },
  )
  .then((code) => {
    new Entry(
      `io.dela.${createHash('sha256').update(resolve(profile)).digest('hex')}`,
      'credentials-key',
    ).deletePassword();
    closeDatabase();
    if (process.platform !== 'win32') rmSync(profile, { recursive: true, force: true });
    app.exit(code);
  });
