// 内置扩展须能逐个移除。校园应用只能通过 SDK 接入。
import { parseSync, traverse } from '@babel/core';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';

const root = resolve(import.meta.dirname, '..');
if (existsSync(resolve(root, 'src/sjtu'))) throw new Error('校园应用的实现应位于 Dela-Apps');
const sources = [
  'src/**/*',
  'packages/*/src/**/*',
  'extensions/*/*',
  'extensions/*/{src,main,view,data,demo,test}/**/*',
];
for (const file of globSync(
  sources.map((path) => path + '.{ts,tsx}'),
  { cwd: root },
)) {
  const [area, name] = file.split(sep);
  const text = readFileSync(resolve(root, file), 'utf8');
  const ast = parseSync(text, {
    configFile: false,
    babelrc: false,
    parserOpts: {
      plugins: file.endsWith('.tsx') ? ['typescript', 'jsx'] : ['typescript'],
      createImportExpressions: true,
    },
  });
  if (!ast) throw new Error(`无法解析 ${file}`);
  traverse.cheap(ast, (node) => {
    if (
      node.type !== 'ImportDeclaration' &&
      node.type !== 'ExportNamedDeclaration' &&
      node.type !== 'ExportAllDeclaration' &&
      node.type !== 'ImportExpression' &&
      node.type !== 'TSImportType'
    )
      return;
    const source = node.type === 'TSImportType' ? node.argument : node.source;
    if (source?.type !== 'StringLiteral') return;
    const [folder, module] = source.value.startsWith('.')
      ? relative(root, resolve(root, dirname(file), source.value)).split(sep)
      : source.value === '@dela-agent/library'
        ? ['extensions', 'library']
        : [];
    if (folder === 'extensions' && (area !== 'extensions' || name !== module)) {
      console.error(
        `${file}:${source.loc?.start.line} 不能直接依赖可选扩展 ${module}，请由宿主按需装配。`,
      );
      process.exitCode = 1;
    }
    if (
      (folder === 'src' && module === 'sjtu') ||
      /(^|[\\/])(?:Dela-Apps|@dela-apps)(?:[\\/]|$)/i.test(source.value)
    ) {
      console.error(
        `${file}:${source.loc?.start.line} 禁止直接导入校园应用，请使用 SDK 提供的扩展点。`,
      );
      process.exitCode = 1;
    }
  });
}
