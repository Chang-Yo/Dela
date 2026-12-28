import { Scanner } from '@tailwindcss/oxide';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { unresolvedClasses } from './style-candidates.ts';

it('只识别合并配置中的分组名，仍报告同文件和其他文件里的同名样式', () => {
  const base = mkdtempSync(join(tmpdir(), 'dela-style-lint-'));
  try {
    writeFileSync(
      join(base, 'component.js'),
      `import { extendTailwindMerge as merge } from 'tailwind-merge';
       const conflicts = { "border-w-x": ["border-w-l", "border-w-r", "border-w-s"] };
       const cx = merge({ extend: { conflictingClassGroups: conflicts } });
       export const button = cx("border-w-l bg-misspelled");`,
    );
    writeFileSync(join(base, 'app.tsx'), '<div className="border-w-r" />');
    const scanner = new Scanner({ sources: [{ base, pattern: '**/*', negated: false }] });
    const missing = scanner
      .scan()
      .filter((name) => /^(border-|bg-)/.test(name))
      .sort();
    expect(missing).toHaveLength(5);
    expect(unresolvedClasses(scanner, missing)).toEqual([
      'bg-misspelled',
      'border-w-l',
      'border-w-r',
    ]);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
