import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';

it('closes all watchers and exits when an initial MCP build fails', () => {
  const directory = mkdtempSync(join(tmpdir(), 'dela-mcp-watch-'));
  try {
    for (const [name, source] of [
      ['a-valid', 'console.log("ready");'],
      ['b-invalid', 'export const broken = ;'],
    ] as const) {
      const scripts = join(directory, 'src/sjtu', name, 'main/agent');
      mkdirSync(scripts, { recursive: true });
      writeFileSync(join(scripts, 'run.ts'), source);
    }
    const runner = join(directory, 'check.ts');
    writeFileSync(
      runner,
      `import { buildMcp } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'build-mcp.ts')).href)};
try { await buildMcp(true); process.exitCode = 1; }
catch { console.log('BUILD_FAILED_AND_CLEANED'); }`,
    );
    const result = spawnSync(process.execPath, [runner], {
      cwd: directory,
      encoding: 'utf8',
      timeout: 10000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('BUILD_FAILED_AND_CLEANED');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 15000);
