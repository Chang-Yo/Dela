#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const args = process.argv.slice(2);
const { values } = parseArgs({
  args,
  options: {
    demo: { type: 'boolean' },
    debug: { type: 'boolean' },
    resume: { type: 'boolean' },
    interactive: { type: 'boolean' },
    stats: { type: 'boolean' },
    export: { type: 'boolean' },
    desktop: { type: 'boolean' },
  },
});
if (
  values.demo &&
  (values.resume || values.desktop || values.interactive || values.stats || values.export)
)
  throw new Error('--demo 只支持与 --debug 组合');
if (values.desktop && !values.stats && !values.export)
  throw new Error('--desktop 仅用于 --stats 或 --export');
const demo = args.includes('--demo') || (!process.stdin.isTTY && !args.length);
const dir = resolve('.tools/harness');
mkdirSync(dir, { recursive: true });
const root = demo ? mkdtempSync(join(dir, 'demo-')) : join(dir, 'dev');
const home = join(root, 'home');
mkdirSync(home, { recursive: true });
const logDir = args.includes('--desktop')
  ? join(homedir(), '.dela', 'diagnostics')
  : join(root, 'diagnostics');
for (const phase of demo ? ['--begin', '--reopen'] : ['--interactive']) {
  const child = spawnSync(
    process.execPath,
    [
      '--enable-source-maps',
      ...(args.includes('--debug') ? ['--inspect-brk=127.0.0.1:0'] : []),
      join(__dirname, 'harness-dev.cjs'),
      phase,
      root,
      logDir,
      ...args,
    ],
    {
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        PI_CODING_AGENT_DIR: join(root, 'pi'),
        PI_OFFLINE: '1',
      },
      stdio: 'inherit',
      timeout: demo && !values.debug ? 90000 : undefined,
    },
  );
  if (child.error) throw child.error;
  if (child.status !== 0) process.exit(child.status ?? 1);
}
