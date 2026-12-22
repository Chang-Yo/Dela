// 守住 apps/desktop/src/ui 的组件约定（apps/desktop/src/ui/README.md）：文件名、size 与 tone 取值、写法，外部网页只经 HtmlFrame。
import { globSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

type Rule = 'filename' | 'size' | 'tone' | 'style';

const sizes = new Set(['2xs', 'xs', 'sm', 'md', 'lg', 'xl']);
const tones = new Set(['accent', 'success', 'warning', 'danger', 'neutral']);
const isSize = (key: string) => sizes.has(key.replace(/^icon-/, ''));

function variantKeys(source: string, group: 'size' | 'tone'): string[] {
  const keys: string[] = [];
  for (const match of source.matchAll(new RegExp(`(?<![\\w-])${group}\\s*:\\s*\\{`, 'g'))) {
    let depth = 1;
    let index = match.index + match[0].length;
    while (depth > 0 && index < source.length) {
      const char = source.charAt(index);
      if (char === "'" || char === '"' || char === '`') {
        const start = index + 1;
        index = source.indexOf(char, start);
        if (depth === 1 && /^\s*:/.test(source.slice(index + 1)))
          keys.push(source.slice(start, index));
      } else if (char === '{' || char === '(' || char === '[') depth++;
      else if (char === '}' || char === ')' || char === ']') depth--;
      else if (depth === 1 && /[A-Za-z_$]/.test(char)) {
        const word = /^[\w$]+/.exec(source.slice(index))![0];
        if (/^\s*:/.test(source.slice(index + word.length))) keys.push(word);
        index += word.length - 1;
      }
      index++;
    }
  }
  return keys;
}

function exportedNames(source: string): string[] {
  const names = [
    ...source.matchAll(
      /export\s+(?:default\s+)?(?:async\s+)?(?:function|const|let|class|interface|type|enum)\s+(\w+)/g,
    ),
  ].map((match) => match[1]!);
  for (const match of source.matchAll(/export\s*(?:type\s*)?\{([^}]*)\}/g))
    for (const item of match[1]!.split(',')) {
      const name = item
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)
        .pop();
      if (name) names.push(name);
    }
  return names;
}

function violations(file: string, source: string): { rule: Rule; message: string }[] {
  const found: { rule: Rule; message: string }[] = [];
  const expected = file
    .replace(/\.tsx$/, '')
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');
  if (!exportedNames(source).includes(expected))
    found.push({
      rule: 'filename',
      message: `文件名对应的导出名应是 ${expected}，但文件没有导出它：让文件名与主导出名保持一致（dropdown-menu.tsx 导出 DropdownMenu）。`,
    });

  const badSizes = variantKeys(source, 'size').filter((key) => !isSize(key));
  if (badSizes.length > 0)
    found.push({
      rule: 'size',
      message: `size 取值 ${badSizes.join('、')} 不合规：只能用 2xs xs sm md lg xl 或 icon-<这些词>，默认值写 md，不用 default。`,
    });

  const badTones = [
    ...variantKeys(source, 'tone'),
    ...[...source.matchAll(/(?<![\w-])tone\??\s*:\s*((?:'[^']*'\s*\|?\s*)+)/g)].flatMap((match) =>
      [...match[1]!.matchAll(/'([^']*)'/g)].map((literal) => literal[1]!),
    ),
  ].filter((key) => !tones.has(key));
  if (badTones.length > 0)
    found.push({
      rule: 'tone',
      message: `tone 取值 ${[...new Set(badTones)].join('、')} 不合规：只能用 accent success warning danger neutral，不用色相名。`,
    });

  const missing = [
    source.includes('data-slot') ? '' : '根元素缺少 data-slot',
    /export\s*\{[^}]*\}\s*;?\s*$/.test(source) ? '' : '文件末尾没有统一的 export { … }',
  ].filter(Boolean);
  if (missing.length > 0)
    found.push({ rule: 'style', message: `写法不合规：${missing.join('；')}。` });
  return found;
}

// hooks/ 与 lib/ 不放组件，只查根目录与 agent/。
const files = ['apps/desktop/src/ui/', 'apps/desktop/src/ui/agent/', 'shared/src/']
  .flatMap((dir) =>
    readdirSync(join(root, dir), { withFileTypes: true })
      .filter(
        (entry) => entry.isFile() && /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name),
      )
      .map((entry) => dir + entry.name),
  )
  .sort();

const errors: string[] = [];

// 划词解释、聊天摘录都由工作台装配。两边可以共享渲染和数据类型，不能互相加载实现。
for (const [dir, forbidden] of [
  ['apps/desktop/src/modules/document', /(?:^|\/)(?:library|chat|agent|harness)(?:\/|$)/],
  [
    'packages/workbench/src',
    /(?:^|\/)(?:library|chat|agent|harness|editor|document|terminal)(?:\/|$)/,
  ],
  ['packages/editor/src', /(?:^|\/)(?:library|chat|agent|harness)(?:\/|$)/],
  ['packages/markdown/src', /(?:^|\/)(?:library|chat|agent|harness|editor|document)(?:\/|$)/],
  ['apps/desktop/src/modules/chat', /(?:^|\/)(?:library|editor|document)(?:\/|$)/],
  ['packages/harness/src', /(?:^|\/)(?:library|editor)(?:\/|$)|modules\/document\//],
] as const) {
  for (const file of readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })) {
    if (!/\.tsx?$/.test(file)) continue;
    const source = readFileSync(join(root, dir, file), 'utf8');
    for (const [, path] of source.matchAll(/\b(?:from\s*|import\s*(?:\(\s*)?)['"]([^'"\n]+)['"]/g))
      if (path && forbidden.test(path))
        errors.push('  ' + dir + '/' + file + ' [依赖方向] ' + path + ' 应改由工作台接入。');
  }
}
for (const file of files)
  for (const { rule, message } of violations(
    basename(file),
    readFileSync(join(root, file), 'utf8'),
  ))
    errors.push(`  ${file} [${rule}] ${message}`);

for (const dir of [
  'apps/desktop/src',
  'shared/src',
  'host',
  'tests/integration',
  'packages/markdown/src',
  'packages/editor/src',
  'packages/editor/demo',
  'packages/workbench/src',
  'packages/workbench/demo',
  ...globSync('extensions/*/{src,demo,view}', { cwd: root }),
])
  for (const file of readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' }))
    if (
      /\.tsx$/.test(file) &&
      join(root, dir, file) !== join(root, 'shared/src/html-frame.tsx') &&
      /\bsrcDoc\b/.test(readFileSync(join(root, dir, file), 'utf8'))
    )
      errors.push(
        `  ${dir}/${file.replaceAll('\\', '/')} [html-frame] 外部网页只能经 HtmlFrame 显示，不要自己写 iframe srcDoc。`,
      );

if (errors.length > 0) {
  console.log(
    `apps/desktop/src/ui 组件不符合约定（见 apps/desktop/src/ui/README.md）${errors.length} 处：\n${errors.join('\n')}`,
  );
  process.exit(1);
}
