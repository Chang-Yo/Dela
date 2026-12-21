import { openEmailDraft } from '../src/sjtu/mail';
import { registerTaskSource, tasksModule, notifyTaskSourceChange } from '../src/modules/tasks';
import { messagesModule } from '../src/modules/messages';
import { canvasTaskSource } from '../src/sjtu/canvas/main/todo-source';
import { registerResourceResolver } from '@dela/harness/resources';
import { workspaceModule, workspaceResourceResolver } from '../src/modules/workspace';
import { Entry } from '@napi-rs/keyring';
import { createHash } from 'node:crypto';
import { app, safeStorage } from 'electron';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { provideHostPorts } from '@dela/platform/ports';
import { readConfigFile, readServiceEntry, updateServices } from '@dela/platform/config-files';
import { electronPorts } from '../src/app/main/host-electron';
import { openDatabase, closeDatabase } from '@dela/harness/database';
import {
  readCredential,
  writeCredential,
  migrateCredential,
} from '@dela/platform/data/credentials';
import { getCanvasState } from '../src/sjtu/canvas/main/api';
import { modules } from '../src/app/modules';
import { locateBash } from '../src/modules/terminal';
import { campusModule, getCampusSession, flushCampusSession } from '../src/sjtu/campus';
import { readCampusCookies } from '../src/sjtu/campus/main/cookies';
import {
  registerBuiltinSkill,
  ensureBuiltinSkills,
  builtinSkillsDirectory,
} from '@dela/harness/skills';
import { canvasSkill } from '../src/sjtu/canvas/main/agent';
import { requestCampusScript } from '../src/sjtu/campus/runtime';
import { createRequire } from 'node:module';
import { jcourseSkill } from '../src/sjtu/jcourse/main/agent';
import { jcourseCredential } from '../src/sjtu/jcourse/main/api';
import { shuiyuanSkill } from '../src/sjtu/shuiyuan/main/agent';
import { shuiyuanModule } from '../src/sjtu/shuiyuan';
import { canvasModule } from '../src/sjtu/canvas';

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
  for (const skill of [canvasSkill, jcourseSkill, shuiyuanSkill]) registerBuiltinSkill(skill);
  const mailModule = modules.find((item) => item.id === 'mail');
  assert.ok(mailModule?.migrateFiles);
  const timetable = modules.find((item) => item.id === 'timetable');
  const todoModule = modules.find((module) => module.id === 'todo-extension');
  assert.ok(todoModule?.ipc);
  const state = () =>
    todoModule.ipc!.call('state', undefined) as { items: { id: string; title: string }[] };
  const database = openDatabase([
    workspaceModule,
    mailModule,
    canvasModule,
    todoModule,
    tasksModule,
    messagesModule,
    ...(timetable ? [timetable] : []),
  ]);
  timetable?.register?.();
  const academics = modules.find((item) => item.id === 'academics');
  assert.ok(academics?.register);
  academics.register();
  todoModule.register?.();
  mailModule.register?.();
  ensureBuiltinSkills();
  assert.ok(existsSync(join(builtinSkillsDirectory(), 'jcourse', 'SKILL.md')));
  const token = 'fake-canvas-token';
  electronPorts.secrets.write('canvas-token', token);
  migrateCredential('canvas-token');
  assert.equal(readCredential('canvas-token'), token);
  assert.equal(electronPorts.secrets.read('canvas-token'), null);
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
  const fixture = join(profile, 'fixture.cjs');
  writeFileSync(
    fixture,
    `global.fetch = async (url, options) => {
    const parsed = new URL(url);
    if (parsed.origin === 'https://course.sjtu.plus' && parsed.pathname === '/api/auth/me') {
      if (options.headers.Authorization !== 'Bearer fake-jcourse-key') throw new Error('Missing jCourse key');
      return Response.json({ id: 42, username: 'student', email: 'private@example.com' });
    }
    if (parsed.origin === 'https://i.sjtu.edu.cn') {
      if (options.headers.has('Authorization')) throw new Error('Unexpected community key');
      const item = parsed.pathname.includes('funcData') ? { kcdm: 'CS42', kcmc: '测试课程' }
        : parsed.pathname.includes('kscx') ? { kcmc: '测试考试', kssj: '2026-12-20(09:00-11:00)' }
        : { xnm: '2026', xqm: '3', kch: 'CS42', kcmc: '测试成绩', cj: 'A' };
      return Response.json({ items: [{ ...item, xh: 'private-student' }], totalResult: 1, totalPage: 1 });
    }
    if (parsed.origin === 'https://v.sjtu.edu.cn') {
      if (!options.headers.get('Cookie').includes('campus-test=fake-session')) throw new Error('Missing campus cookie');
      return Response.json({ code: null, status: 200, ok: true, dataOk: true,
        data: { afterAssemblyList: [{ bg: 1000, ed: 2000, res: '课堂测试文稿' }] }
      }, { headers: [
        ['Set-Cookie', 'renewed=yes; Path=/; Secure; HttpOnly'],
        ['Set-Cookie', 'campus-test=rotated-session; Path=/; Secure; HttpOnly'],
      ] });
    }
    if (parsed.origin === 'https://shuiyuan.sjtu.edu.cn') {
      if (options.headers['User-Api-Key'] !== 'fake-shuiyuan-key') throw new Error('Missing Shuiyuan key');
      return Response.json({ id: 42, title: '测试话题', posts_count: 1, post_stream: {
        stream: [1], posts: [{ id: 1, post_number: 1, username: 'test', cooked: '<p>帖子正文</p>', created_at: '2026-01-01T00:00:00Z' }]
      }});
    }
    if (options.headers.Authorization !== 'Bearer fake-canvas-token') throw new Error('Missing credential');
    if (parsed.origin !== 'https://oc.sjtu.edu.cn') throw new Error('Unexpected origin');
    if (parsed.pathname === '/api/v1/courses') return Response.json([{ id: 42, name: '脚本课程', course_code: 'CS42', term: { name: '2026 Fall' } }]);
    if (parsed.pathname === '/api/v1/courses/42/assignments') return Response.json([
      { id: 7, name: '脚本作业', published: true, submission: { workflow_state: 'unsubmitted' } },
    ]);
    throw new Error('Unexpected request: ' + parsed.pathname);
  };`,
  );
  const run = (operation: string, input = {}, skill = 'canvas', stdin = false) => {
    const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
    const launch = join(profile, 'launch.sh');
    const inputFile = join(profile, '参数.json');
    if (stdin) writeFileSync(inputFile, JSON.stringify(input));
    const args = stdin
      ? `- < ${quote(inputFile.replaceAll('\\', '/'))}`
      : quote(JSON.stringify(input));
    const script = join(
      builtinSkillsDirectory(),
      skill === 'timetable' ? 'curriculum' : skill,
      'scripts/run.cjs',
    );
    writeFileSync(
      launch,
      `ELECTRON_RUN_AS_NODE=1 ${quote(executable.replaceAll('\\', '/'))} --require ${quote(fixture.replaceAll('\\', '/'))} ${quote(script.replaceAll('\\', '/'))} ${quote(operation)} ${args}`,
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
    for (const secret of [
      token,
      'fake-shuiyuan-key',
      'fake-session',
      'fake-mail-password',
      'fake-jcourse-key',
      'private-student',
    ])
      assert.ok(!result.stdout.includes(secret));
    const payload = JSON.parse(result.stdout);
    return operation === 'help' ? payload : payload.result;
  };
  assert.equal(run('get_canvas_status').credentialSaved, true);
  assert.equal(run('refresh_canvas_courses').courses[0].id, 42);
  assert.equal(getCanvasState().courses[0]?.id, 42);
  assert.equal(run('list_canvas_courses').items[0].name, '脚本课程');
  database.prepare('INSERT INTO canvas_sources VALUES (?, ?, ?)').run(
    'canvas-page:42:test',
    42,
    JSON.stringify({
      id: 'canvas-page:42:test',
      courseId: 42,
      kind: 'page',
      title: '测试页面',
      html: '<p>课程说明</p>',
      url: 'https://oc.sjtu.edu.cn/courses/42/pages/test',
    }),
  );
  const exported = run('link_canvas_source', {
    sourceId: 'canvas-page:42:test',
    directory: profile,
    name: '测试页面',
  });
  assert.ok(readFileSync(exported.path, 'utf8').includes('课程说明'));
  const large = 'cookie'.repeat(5000);
  writeCredential('large-test', large);
  assert.equal(readCredential('large-test'), large);
  assert.equal(run('offerings', { course: '测试课程' }, 'jcourse').items[0].courseCode, 'CS42');
  assert.equal(run('grades', {}, 'academics').items[0].score, 'A');
  writeCredential(jcourseCredential, 'fake-jcourse-key');
  assert.deepEqual(run('me', {}, 'jcourse'), { id: 42, username: 'student' });
  for (const skill of ['canvas', 'shuiyuan', 'todo', 'mail', 'jcourse', 'academics'])
    assert.ok(run('help', {}, skill).length > 0);
  if (timetable) {
    assert.equal(run('exam_schedule', {}, 'timetable').items[0].courseName, '测试考试');
    assert.ok(run('help', {}, 'timetable').length > 0);
    database
      .prepare('INSERT INTO timetable_sync VALUES (?, ?, ?)')
      .run('2026-2027-1', '2026-09-01T00:00:00Z', '2026-09-07');
    database
      .prepare(`INSERT INTO timetable_lessons
      (semester, source_id, course_code, course_name, weekday, start_period, end_period, periods_text, weeks_text, week_numbers)
      VALUES (?, ?, ?, ?, 1, 1, 2, '1-2', '1-16', '[1,2]')`)
      .run('2026-2027-1', 'test', 'CS42', '共享课表');
    const schedule = run(
      'query_schedule',
      { semester: '2026-2027-1', startDate: '2026-09-07', endDate: '2026-09-07' },
      'timetable',
    );
    assert.equal(schedule.items[0].title, '共享课表');
  }
  electronPorts.secrets.write(
    'shuiyuan-key',
    JSON.stringify({
      key: 'fake-shuiyuan-key',
      clientId: 'fake-client',
      username: 'test',
      boundAt: '2026-01-01',
    }),
  );
  migrateCredential('shuiyuan-key');
  assert.equal(run('shuiyuan_status', {}, 'shuiyuan').connected, true);
  assert.equal(run('read_shuiyuan_topic', { topicId: 42 }, 'shuiyuan').title, '测试话题');
  const topic = run('link_shuiyuan_topic', { topicId: 42, directory: profile }, 'shuiyuan');
  assert.ok(readFileSync(topic.path, 'utf8').includes('帖子正文'));
  writeFileSync(
    join(profile, 'campus-session.bin'),
    safeStorage.encryptString(
      JSON.stringify([
        {
          name: 'campus-test',
          value: 'fake-session',
          domain: 'v.sjtu.edu.cn',
          hostOnly: true,
          path: '/',
          secure: true,
          httpOnly: true,
          session: true,
        },
      ]),
    ),
  );
  const campus = await getCampusSession();
  assert.equal((await campus.cookies.get({ name: 'campus-test' }))[0]?.value, 'fake-session');
  await flushCampusSession();
  const original = globalThis.fetch;
  try {
    createRequire(fixture)(fixture);
    const transcript = await requestCampusScript(
      'https://v.sjtu.edu.cn/jy-application-resourcemanage/v1/course/ai/translate/12?useOriginal=true',
      { service: '交大视频', loginError: '需要登录' },
    );
    assert.ok(transcript.includes('课堂测试文稿'));
  } finally {
    globalThis.fetch = original;
  }
  assert.ok(
    readCampusCookies().getCookieStringSync('https://v.sjtu.edu.cn/').includes('renewed=yes'),
  );
  await campus.cookies.set({ url: 'https://v.sjtu.edu.cn/', name: 'desktop-change', value: 'ok' });
  await getCampusSession();
  assert.equal((await campus.cookies.get({ name: 'renewed' }))[0]?.value, 'yes');
  assert.equal((await campus.cookies.get({ name: 'campus-test' }))[0]?.value, 'rotated-session');
  assert.ok(
    readCampusCookies().getCookieStringSync('https://v.sjtu.edu.cn/').includes('renewed=yes'),
  );
  registerTaskSource(canvasTaskSource);
  notifyTaskSourceChange(false);
  assert.equal(run('refresh_assignments').total, 1);
  assert.equal(state().items[0]?.title, '脚本作业');
  assert.equal(run('query_todos', {}, 'todo').items[0].title, '脚本作业');
  const saved = run('save_todo', { title: '中文 "JSON" \'quoted\' 待办' }, 'todo');
  const personal = saved.items.find((item: { source: string }) => item.source === 'personal');
  assert.equal(state().items.find((item) => item.id === personal.id)?.title, personal.title);
  assert.equal(run('remove_todo', { id: personal.id }, 'todo').items.length, 1);
  electronPorts.secrets.write(
    'mail-credentials',
    JSON.stringify({ address: 'test@example.com', password: 'fake-mail-password' }),
  );
  assert.deepEqual(await mailModule.migrateFiles(), []);
  assert.equal(electronPorts.secrets.read('mail-credentials'), null);
  assert.ok(readCredential('mail-credentials'));
  database
    .prepare(
      'INSERT INTO mail_accounts (id, address, imap_host, imap_port, created_at) VALUES (1, ?, ?, 993, ?)',
    )
    .run('test@example.com', 'example.invalid', '2026-01-01');
  database
    .prepare(
      "INSERT INTO mail_folders (id, account_id, path, name) VALUES (1, 1, 'INBOX', '收件箱')",
    )
    .run();
  database
    .prepare('INSERT INTO mail_messages (folder_id, uid, subject, snippet) VALUES (1, 1, ?, ?)')
    .run('脚本测试邮件', '预览文字');
  assert.equal(run('list_mail_folders', {}, 'mail').items[0].id, 1);
  assert.equal(run('search_mail', { query: '测试' }, 'mail').items[0].subject, '脚本测试邮件');
  const attachment = join(profile, '草稿附件.txt');
  writeFileSync(attachment, '附件正文');
  const longBody = '中文正文 "quoted"\n'.repeat(4000);
  const draft = run(
    'prepare_email',
    {
      to: ['recipient@example.com'],
      subject: '测试草稿',
      text: longBody,
      attachments: [{ type: 'workspace', id: attachment }],
    },
    'mail',
    true,
  );
  registerResourceResolver('workspace', workspaceResourceResolver);
  const opened = await openEmailDraft(draft.draftId);
  assert.equal(opened.subject, '测试草稿');
  assert.equal(opened.text, longBody);
  assert.equal(opened.files.length, 1);
  assert.equal(opened.files[0]?.name, '草稿附件.txt');
  const independent = ['canvas-token', 'shuiyuan-key', 'mail-credentials', jcourseCredential];
  const savedCredentials = independent.map(readCredential);
  assert.ok(savedCredentials.every(Boolean));
  await campusModule.ipc!.call('logout', undefined);
  assert.equal(readCredential('campus-cookies'), null);
  assert.equal(await campusModule.ipc!.call('hasCookies', undefined), false);
  assert.deepEqual(independent.map(readCredential), savedCredentials);

  await campus.cookies.set({ url: 'https://v.sjtu.edu.cn/', name: 'session', value: 'new' });
  await flushCampusSession();
  const session = readCredential('campus-cookies');
  assert.ok(
    readCampusCookies().getCookieStringSync('https://v.sjtu.edu.cn/').includes('session=new'),
  );
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, options) => {
      assert.equal(url, 'https://shuiyuan.sjtu.edu.cn/user-api-key/revoke');
      assert.equal(options?.method, 'POST');
      return new Response(null, { status: 204 });
    };
    await shuiyuanModule.ipc!.call('unbind', undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(readCredential('shuiyuan-key'), null);
  assert.equal(readCredential('campus-cookies'), session);
  assert.equal(readCredential('canvas-token'), token);
  await canvasModule.ipc!.call('disconnect', undefined);
  assert.equal(readCredential('campus-cookies'), session);
  assert.equal(await campusModule.ipc!.call('hasCookies', undefined), true);
  assert.equal(run('query_todos', {}, 'todo').total, 0);
  assert.equal(run('get_canvas_status').credentialSaved, false);
  console.log(
    'PASS: skills via Bash, credential isolation and migration, shared tasks, mail drafts and exports',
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
