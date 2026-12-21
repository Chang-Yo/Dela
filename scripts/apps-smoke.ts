// 只运行指定的课堂视频发行包。使用临时配置和本地课程样本，不向服务商发请求。
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { app } from 'electron';
import { z } from 'zod';
import { AppHost, inspectPackage } from '@dela-agent/app-host';
import { mcpToolDescriptors, appToolOwner } from '@dela-agent/harness/mcp';
import { listSkills, appSkillOwner } from '@dela-agent/harness/skills';
import { closeDatabase, openDatabase } from '@dela-agent/harness/database';
import { provideHostPorts } from '@dela-agent/platform/ports';
import { electronPorts } from '../src/app/main/host-electron';
import { workspaceModule } from '../src/modules/workspace';
import { activateApp, registerAppConnection } from '../src/modules/apps';

const profile = mkdtempSync(join(tmpdir(), 'dela-apps-smoke-'));
for (const name of ['userData', 'documents', 'home'] as const) app.setPath(name, profile);
process.env.DELA_USER_DATA = profile;

async function verify() {
  await app.whenReady();
  const path = process.argv[2];
  if (!path) throw new Error('用法：pnpm smoke:apps <课堂视频发行包.delaapp>');
  const pkg = await inspectPackage(resolve(path));
  const { id } = pkg.manifest;
  assert.equal(id, 'sjtu.classroom');
  assert.equal(pkg.publisher, 'ec1f2d68236007ed3487d7f1747ea0eb25190e2ee48e5789b6e88932e9a6f077');
  provideHostPorts(electronPorts);
  openDatabase([workspaceModule]);
  const grant = 'sjtu.campus/classroom.read';
  const read = {
    publisher: pkg.publisher,
    account: async () => 'student-a',
    async call(input: unknown) {
      const url = new URL(z.string().parse(input));
      assert.equal(url.origin, 'https://v.sjtu.edu.cn');
      if (url.pathname.endsWith('/list/termYear')) return [{ id: 1, currentTerm: true }];
      if (url.pathname.endsWith('/translate/12'))
        return {
          ok: true,
          status: 200,
          data: {
            afterAssemblyList: [
              { bg: 100, ed: 5000, res: '上一个时间段' },
              { bg: 61000, ed: 70000, res: '课堂测试文稿' },
            ],
          },
        };
      const records = url.pathname.endsWith('/myself/curriculum')
        ? [{ teclId: 1, subjCode: 'CS', subjName: '本地课程' }]
        : [];
      return { ok: true, data: { records, pageCount: 1 } };
    },
  };
  registerAppConnection(grant, read);
  registerAppConnection('sjtu.campus/classroom.media', {
    publisher: pkg.publisher,
    account: read.account,
    async call() {
      throw new Error('Unexpected media');
    },
  });
  let live: ReturnType<typeof activateApp>;
  const host = new AppHost(join(profile, 'apps'), (item) => {
    live = activateApp(
      item,
      async () => false,
      () => {
        throw new Error('Unexpected account change');
      },
    );
    return live.dispose;
  });
  try {
    host.install(pkg);
    const skill = (await listSkills()).find((s) => s.origin === 'app' && s.name === 'classroom');
    assert.ok(skill?.enabled);
    const owner = appSkillOwner(skill.path);
    assert.equal(owner?.app.id, id);
    assert.equal((await mcpToolDescriptors({ includeApps: false })).descriptors.length, 0);
    const { descriptors } = await mcpToolDescriptors({ waitForConnecting: true });
    assert.equal(descriptors.length, 4);
    const tool = descriptors.find((t) =>
      t.definition.name.endsWith('read_classroom_transcript'),
    )?.definition;
    assert.ok(tool);
    assert.equal(appToolOwner(tool.name)?.version, pkg.manifest.version);
    const invoke = () =>
      tool.execute(
        'read',
        { courseId: 1, videoId: 12, startSeconds: 60, endSeconds: 120 },
        undefined,
        undefined,
        undefined as never,
      );
    const result = await invoke();
    const content = z
      .object({ structuredContent: z.object({ text: z.string(), playback: z.url() }) })
      .parse(result.structuredContent).structuredContent;
    assert.ok(content.text.includes('课堂测试文稿') && !content.text.includes('上一个时间段'));
    const target = { id, view: 'main' };
    const page = await live!.open({
      ...target,
      link: new URL(content.playback).pathname.split('/').at(-1),
    });
    assert.deepEqual(page.params, { courseId: 1, videoId: 12, seconds: 60 });
    assert.equal((await live!.page()!.serve(new Request(page.url), new URL(page.url))).status, 200);
    const courses = () => live!.request('backend.call', { method: 'courses' });
    assert.deepEqual(await courses(), [{ id: 1, code: 'CS', name: '本地课程' }]);
    host.setAgent(id, false);
    assert.ok(owner.signal.aborted);
    assert.equal((await mcpToolDescriptors()).descriptors.length, 0);
    await assert.rejects(async () => invoke(), /unavailable/);
    assert.deepEqual(await courses(), [{ id: 1, code: 'CS', name: '本地课程' }]);
    host.grant(id, 'connections:' + grant, false);
    await assert.rejects(courses(), /未获授权/);
    host.uninstall(id);
    assert.equal(host.list().length, 0);
    console.log(
      'App smoke passed: signed package, skill, 4 tools, local-only discovery, citation, page, revocation, uninstall.',
    );
  } finally {
    host.close();
    closeDatabase();
  }
}
void verify()
  .then(
    () => 0,
    (error: unknown) => {
      console.error(error);
      return 1;
    },
  )
  .then((code) => {
    if (process.platform !== 'win32') rmSync(profile, { recursive: true, force: true });
    app.exit(code);
  });
