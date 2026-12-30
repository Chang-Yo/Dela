import { expect, it, vi } from 'vitest';
import { installMagpiePlugin, magpiePluginStatus } from './magpie';

const execFile = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFile }));

it('能识别 Magpie 首次安装前的空列表和安装后的带版本包名', async () => {
  let output = '[]';
  execFile.mockImplementation((program, _args, _options, done) =>
    done(null, program === 'reg' ? '' : output, ''),
  );
  expect(await magpiePluginStatus()).toBe('not-installed');
  output = JSON.stringify({ plugins: [{ spec: 'magpie-agent-dela@latest' }] });
  expect(await magpiePluginStatus()).toBe('installed');
});

it.each([
  ["https://registry.npmjs.org (npm's own)", 'https://registry.npmmirror.com'],
  ['https://npm.example.org (from NPM_CONFIG_REGISTRY)', undefined],
] as const)('只在默认源下为插件安装临时指定国内镜像：%s', async (registry, mirror) => {
  const original = process.env.BUN_CONFIG_REGISTRY;
  const commands: string[][] = [];
  let installEnv: NodeJS.ProcessEnv | undefined;
  execFile.mockImplementation((program, args, options, done) => {
    if (program === 'reg') return done(null, '', '');
    commands.push(args);
    if (args[1] === 'add') installEnv = options.env;
    done(null, args[1] === 'registry' ? registry : '', '');
  });
  expect(await installMagpiePlugin()).toBe(true);
  expect(commands).toEqual([
    ['plugin', 'registry'],
    ['plugin', 'add', 'magpie-agent-dela'],
  ]);
  expect(installEnv?.BUN_CONFIG_REGISTRY).toBe(mirror);
  expect(process.env.BUN_CONFIG_REGISTRY).toBe(original);
});
