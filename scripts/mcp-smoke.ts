import { openEmailDraft } from '../src/sjtu/mail';
import {
  getTodoState,
  publishTodoState,
  registerTaskSource,
  todoModule,
} from '../src/modules/todo';
import { canvasTaskSource } from '../src/sjtu/canvas/main/todo-source';
import { registerResourceResolver } from '../src/core/capabilities/resources';
import { workspaceModule, workspaceResourceResolver } from '../src/modules/workspace';
import { Entry } from '@napi-rs/keyring';
import { createHash } from 'node:crypto';
import { app, safeStorage } from 'electron';
import assert from 'node:assert/strict';
import type { McpClient } from '@earendil-works/pi-mcp';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { provideHostPorts } from '../src/core/ports';
import { electronPorts } from '../src/app/main/host-electron';
import { openDatabase, closeDatabase } from '../src/app/main/database';
import { readCredential, writeCredential, migrateCredential } from '../src/core/data/credentials';
import { getCanvasState } from '../src/sjtu/canvas/main/api';
import { modules } from '../src/app/modules';
import { campusModule, getCampusSession, flushCampusSession } from '../src/sjtu/campus';
import { readCampusCookies } from '../src/sjtu/campus/main/cookies';
import {
  registerBuiltinMcp,
  builtinMcpConfig,
  listMcpServers,
  mcpTools,
  publishBuiltinMcpServers,
  updateMcpServer,
} from '../src/core/capabilities/mcp';
import { builtinToolDefinitions } from '../src/core/capabilities/tools';
import { canvasMcp } from '../src/sjtu/canvas/main/agent';
import { classroomMcp } from '../src/sjtu/classroom/main/agent';
import { jcourseMcp } from '../src/sjtu/jcourse/main/agent';
import { jcourseCredential } from '../src/sjtu/jcourse/main/api';
import { shuiyuanMcp } from '../src/sjtu/shuiyuan/main/agent';
import { shuiyuanModule } from '../src/sjtu/shuiyuan';
import { canvasModule } from '../src/sjtu/canvas';

const clients = new Map<string, McpClient>();
const profile = mkdtempSync(join(tmpdir(), 'dela-mcp-中文-'));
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
        name === 'mcp' ? join(bundle, 'out/mcp') : electronPorts.paths.bundled(name),
    },
  });
  for (const service of [canvasMcp, classroomMcp, jcourseMcp, shuiyuanMcp])
    registerBuiltinMcp(service);
  const mailModule = modules.find((item) => item.id === 'mail');
  assert.ok(mailModule?.migrateFiles);
  const timetable = modules.find((item) => item.id === 'timetable');
  const database = openDatabase([
    workspaceModule,
    mailModule,
    canvasModule,
    todoModule,
    ...(timetable ? [timetable] : []),
  ]);
  timetable?.register?.();
  const academics = modules.find((item) => item.id === 'academics');
  assert.ok(academics?.register);
  academics.register();
  todoModule.register?.();
  mailModule.register?.();
  publishBuiltinMcpServers();
  const published = JSON.parse(readFileSync(join(profile, '.dela', 'mcp.json'), 'utf8')).mcpServers;
  const services = listMcpServers();
  assert.deepEqual(Object.keys(published).sort(), services.map((item) => item.id).sort());
  assert.equal(services.length, timetable ? 7 : 6);
  assert.ok(
    services.every(
      (server) => server.builtin && server.enabled && server.tools?.length === server.toolCount,
    ),
  );
  const tools = await mcpTools();
  assert.equal(
    tools.length,
    services.reduce((total, item) => total + (item.toolCount ?? 0), 0),
  );
  assert.ok(listMcpServers().every((server) => server.status === 'disconnected'));
  const original = tools.find((tool) => tool.label === 'dela-canvas/get_canvas_status');
  assert.ok(original);
  const local = await original.execute('status', {}, undefined, undefined, undefined as never);
  assert.ok(!local.isError);
  assert.deepEqual(
    listMcpServers()
      .filter((item) => item.status === 'connected')
      .map((item) => item.id),
    ['dela-canvas'],
  );
  await updateMcpServer('dela-canvas', { enabled: false });
  assert.ok(!(await mcpTools()).some((tool) => tool.label.startsWith('dela-canvas/')));
  await assert.rejects(
    async () => original.execute('stale', {}, undefined, undefined, undefined as never),
    /dela-canvas is unavailable/,
  );
  await updateMcpServer('dela-canvas', { enabled: true });
  assert.equal((await mcpTools()).length, tools.length);
  const token = 'fake-canvas-token';
  electronPorts.secrets.write('canvas-token', token);
  migrateCredential('canvas-token');
  assert.equal(readCredential('canvas-token'), token);
  assert.equal(electronPorts.secrets.read('canvas-token'), null);
  const fixture = join(profile, 'fixture.cjs');
  writeFileSync(
    fixture,
    `global.fetch = async (url, options) => {
    if (process.env.HTTPS_PROXY || process.env.http_proxy) throw new Error('Agent proxy leaked to MCP');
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
  const sdk = await import('@earendil-works/pi-mcp');
  const todos = builtinToolDefinitions().filter((tool) => tool.domain === 'todo');
  assert.deepEqual(todos.map((tool) => tool.name).sort(), [
    'todo_query',
    'todo_remove',
    'todo_save',
  ]);
  const run = async (operation: string, input = {}, module = 'canvas') => {
    if (module === 'todo') {
      const todo = todos.find((tool) => tool.name === operation);
      assert.ok(todo);
      return JSON.parse(JSON.stringify(await todo.execute(input)));
    }
    const id = 'dela-' + module;
    let client = clients.get(id);
    if (!client) {
      const { delaBuiltin, ...launch } = published[id];
      assert.equal(delaBuiltin, id);
      assert.deepEqual(launch, JSON.parse(builtinMcpConfig(id)).mcpServers[id]);
      assert.deepEqual(Object.keys(launch.env).sort(), [
        'DELA_STORAGE',
        'DELA_USER_DATA',
        'ELECTRON_RUN_AS_NODE',
      ]);
      assert.equal(launch.env.DELA_USER_DATA, profile);
      assert.equal(launch.command, process.execPath);
      client = new sdk.McpClient({ name: 'test', version: '1' });
      clients.set(id, client);
      const transport = new sdk.StdioTransport({
        command: executable,
        args: ['--require', fixture, ...launch.args],
        env: {
          ...launch.env,
          NODE_USE_ENV_PROXY: '1',
          HTTPS_PROXY: 'http://127.0.0.1:7890',
          http_proxy: 'http://127.0.0.1:7890',
        },
      });
      try {
        await client.connect(transport);
      } catch (error) {
        console.error(id, transport.stderr);
        throw error;
      }
      const manifest = await client.listTools();
      assert.deepEqual(
        manifest.map((tool) => id + '/' + tool.name).sort(),
        tools
          .filter((tool) => tool.label.startsWith(id + '/'))
          .map((tool) => tool.label)
          .sort(),
      );
    }
    const result = await client.callTool(operation, input);
    const serialized = JSON.stringify(result);
    for (const secret of [
      token,
      'fake-shuiyuan-key',
      'fake-session',
      'fake-mail-password',
      'fake-jcourse-key',
      'private-student',
    ])
      assert.ok(!serialized.includes(secret));
    assert.ok(!result.isError, serialized);
    return JSON.parse(serialized).structuredContent;
  };
  assert.equal((await run('get_canvas_status')).credentialSaved, true);
  assert.equal((await run('refresh_canvas_courses')).courses[0].id, 42);
  assert.equal(getCanvasState().courses[0]?.id, 42);
  assert.equal((await run('list_canvas_courses')).items[0].name, '脚本课程');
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
  const exported = await run('link_canvas_source', {
    sourceId: 'canvas-page:42:test',
    directory: profile,
    name: '测试页面',
  });
  assert.ok(readFileSync(exported.path, 'utf8').includes('课程说明'));
  const large = 'cookie'.repeat(5000);
  writeCredential('large-test', large);
  assert.equal(readCredential('large-test'), large);
  assert.equal(
    (await run('offerings', { course: '测试课程' }, 'jcourse')).items[0].courseCode,
    'CS42',
  );
  assert.equal((await run('grades', {}, 'academics')).items[0].score, 'A');
  const jcourse = clients.get('dela-jcourse')!;
  const invalid = await jcourse.callTool('delete_review', { review_id: 1 });
  assert.equal(invalid.isError, true);
  assert.ok(JSON.stringify(invalid.content).includes('confirmed'));
  assert.equal((await jcourse.callTool('grades', {})).isError, true);
  writeCredential(jcourseCredential, 'fake-jcourse-key');
  assert.deepEqual(await run('me', {}, 'jcourse'), { id: 42, username: 'student' });
  if (timetable) {
    assert.equal((await run('exam_schedule', {}, 'timetable')).items[0].courseName, '测试考试');
    database
      .prepare('INSERT INTO timetable_sync VALUES (?, ?, ?)')
      .run('2026-2027-1', '2026-09-01T00:00:00Z', '2026-09-07');
    database
      .prepare(`INSERT INTO timetable_lessons
      (semester, source_id, course_code, course_name, weekday, start_period, end_period, periods_text, weeks_text, week_numbers)
      VALUES (?, ?, ?, ?, 1, 1, 2, '1-2', '1-16', '[1,2]')`)
      .run('2026-2027-1', 'test', 'CS42', '共享课表');
    const schedule = await run(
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
  assert.equal((await run('shuiyuan_status', {}, 'shuiyuan')).connected, true);
  assert.equal((await run('read_shuiyuan_topic', { topicId: 42 }, 'shuiyuan')).title, '测试话题');
  const topic = await run('link_shuiyuan_topic', { topicId: 42, directory: profile }, 'shuiyuan');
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
  const transcript = await run('read_classroom_transcript', { videoId: 12 }, 'classroom');
  assert.ok(transcript.text.includes('课堂测试文稿'));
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
  publishTodoState();
  assert.equal((await run('refresh_assignments')).total, 1);
  assert.equal(getTodoState().items[0]?.title, '脚本作业');
  assert.equal((await run('todo_query', {}, 'todo')).items[0].title, '脚本作业');
  const saved = await run('todo_save', { title: '中文 "JSON" \'quoted\' 待办' }, 'todo');
  const personal = saved.items.find((item: { source: string }) => item.source === 'personal');
  assert.equal(getTodoState().items.find((item) => item.id === personal.id)?.title, personal.title);
  assert.equal((await run('todo_remove', { id: personal.id }, 'todo')).items.length, 1);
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
  assert.equal((await run('list_mail_folders', {}, 'mail')).items[0].id, 1);
  assert.equal(
    (await run('search_mail', { query: '测试' }, 'mail')).items[0].subject,
    '脚本测试邮件',
  );
  const attachment = join(profile, '草稿附件.txt');
  writeFileSync(attachment, '附件正文');
  const longBody = '中文正文 "quoted"\n'.repeat(4000);
  const draft = await run(
    'prepare_email',
    {
      to: ['recipient@example.com'],
      subject: '测试草稿',
      text: longBody,
      attachments: [{ type: 'workspace', id: attachment }],
    },
    'mail',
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
  assert.equal((await run('shuiyuan_status', {}, 'shuiyuan')).connected, false);
  assert.equal(readCredential('campus-cookies'), session);
  assert.equal(readCredential('canvas-token'), token);
  await canvasModule.ipc!.call('disconnect', undefined);
  assert.equal(readCredential('campus-cookies'), session);
  assert.equal(await campusModule.ipc!.call('hasCookies', undefined), true);
  assert.equal((await run('todo_query', {}, 'todo')).total, 0);
  assert.equal((await run('get_canvas_status')).credentialSaved, false);
  console.log(
    'PASS: %d stdio MCP servers, %d MCP tools, %d todo tools, credentials, shared tasks, mail drafts and exports',
    services.length,
    tools.length,
    todos.length,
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
  .then(async (code) => {
    await Promise.all([...clients.values()].map((client) => client.close()));
    new Entry(
      `io.dela.${createHash('sha256').update(resolve(profile)).digest('hex')}`,
      'credentials-key',
    ).deletePassword();
    closeDatabase();
    if (process.platform !== 'win32') rmSync(profile, { recursive: true, force: true });
    app.exit(code);
  });
