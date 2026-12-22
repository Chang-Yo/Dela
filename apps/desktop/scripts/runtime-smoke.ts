// 直接执行 Pi 的本地工具与本地模块工具与脚本，不调用模型或真实校园接口。
import { app } from 'electron';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { locateBash, prependRuntimePath } from '../src/modules/terminal';
import { locateSsh } from '@dela-agent/platform/remote/transport';
import { loadPi } from '@dela-agent/harness/pi';
import { createRunCodeTool } from '@dela-agent/harness/run-code';
import { agentEnvironment } from '@dela-agent/harness/environment';
import { closeDatabase, openDatabase } from '@dela-agent/harness/database';
import { modules } from '../src/bootstrap/modules';
import { provideHostPorts } from '@dela-agent/platform/ports';
import { electronPorts } from '../src/main/host-electron';
import { documentModule } from '../src/modules/document';
import { workspaceModule } from '../src/modules/workspace';

const root = resolve('.');
const profile = mkdtempSync(join(tmpdir(), 'dela-runtime-中文-'));
// setAppPath 是 Electron 未写进类型的内部接口，让打包后的随包路径指回仓库。
(app as typeof app & { setAppPath(path: string): void }).setAppPath(root);
for (const name of ['userData', 'documents', 'home'] as const) app.setPath(name, profile);
// 隔离 Pi 的二进制缓存，禁用缺少工具时的联网下载，确保测试命中随包工具。
process.env.PI_CODING_AGENT_DIR = join(profile, 'pi');
process.env.PI_OFFLINE = '1';
if (process.platform === 'darwin') process.env.PATH = '/usr/bin:/bin';

const text = (result: { content: { type: string; text?: string }[]; isError?: boolean }) => {
  assert.notEqual(result.isError, true);
  return result.content
    .filter((item) => item.type === 'text')
    .map((item) => item.text)
    .join('\n');
};
const timeout = setTimeout(() => app.exit(1), 30000);
app.whenReady().then(async () => {
  let exitCode = 1;
  try {
    provideHostPorts(electronPorts);
    openDatabase(modules);
    modules.find((module) => module.id === 'todo-extension')?.register?.();
    workspaceModule.register?.();
    documentModule.register?.();
    prependRuntimePath();
    const tools = join(
      root,
      '../..',
      'vendor',
      'bin',
      ...(process.platform === 'darwin' ? [`darwin-${process.arch}`] : []),
    );
    const separator = process.platform === 'win32' ? ';' : ':';
    assert.equal(process.env.PATH!.split(separator)[0], tools);
    for (const tool of ['rg', 'fd']) {
      const found = execFileSync(
        process.platform === 'win32' ? 'where' : '/usr/bin/which',
        [tool],
        { encoding: 'utf8' },
      )
        .trim()
        .split(/\r?\n/)[0];
      assert.equal(found, join(tools, `${tool}${process.platform === 'win32' ? '.exe' : ''}`));
    }
    execFileSync(locateSsh(), ['-V'], { stdio: 'pipe', timeout: 5000 });
    const options = await agentEnvironment().sessionOptions(null, profile);
    const pi = await loadPi();
    const runCode = createRunCodeTool({ inlineTools: [], getLiveTools: async () => [] });
    const computed = await runCode.execute(
      'smoke-code',
      { code: 'return 6 * 7' },
      undefined,
      undefined,
      undefined as never,
    );
    assert.equal(text(computed), '42');
    const bash = pi.createBashTool(profile, {
      shellPath: locateBash(),
      commandPrefix: options.commandPrefix,
    });
    const response = JSON.parse(
      text(
        await bash.execute('smoke-bash', {
          command:
            'ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" -e \'console.log(JSON.stringify({profile:process.env.DELA_USER_DATA}))\'',
          timeout: 5,
        }),
      ),
    );
    assert.equal(response.profile, profile);
    writeFileSync(join(profile, 'fixture 测试.txt'), 'dela-runtime-needle 中文\n');
    assert.match(
      text(
        await pi.createGrepTool(profile).execute('smoke-grep', { pattern: 'dela-runtime-needle' }),
      ),
      /dela-runtime-needle/,
    );
    assert.match(
      text(await pi.createFindTool(profile).execute('smoke-find', { pattern: '*.txt' })),
      /fixture 测试\.txt/,
    );
    const reader = options.customTools.find((tool) => tool.name === 'read_resource')!;
    const result = await reader.execute(
      'smoke-resource',
      {
        ref: { type: 'workspace', id: join(profile, 'fixture 测试.txt') },
      },
      undefined,
      undefined,
      undefined as never,
    );
    assert.match(text(result), /dela-runtime-needle/);
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a12sAAAAASUVORK5CYII=';
    const imagePath = join(profile, 'fixture.png');
    writeFileSync(imagePath, Buffer.from(png, 'base64'));
    const imageResult = await reader.execute(
      'smoke-image',
      {
        ref: { type: 'workspace', id: imagePath },
      },
      undefined,
      undefined,
      undefined as never,
    );
    assert.ok(
      imageResult.content.some((item) => item.type === 'image' && item.mimeType === 'image/png'),
    );
    console.log(
      'Runtime smoke passed: QuickJS worker, platform Bash/SSH, bundled rg/fd, Pi bash/grep/find, native resource tool and Electron Node script.',
    );
    exitCode = 0;
  } catch (error) {
    console.error(error);
  } finally {
    clearTimeout(timeout);
    closeDatabase();
    // Windows 上 Chromium 退出前一直占着 userData 里的着色器缓存，目录留给系统临时目录回收。
    if (process.platform !== 'win32') rmSync(profile, { recursive: true, force: true });
    app.exit(exitCode);
  }
});
