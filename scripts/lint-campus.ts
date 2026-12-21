// 内置扩展须能逐个移除。校园登录独立于各项业务，其他交大模块不能引用课表。
import { parseSync, traverse } from '@babel/core';
import { globSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';

const root = resolve(import.meta.dirname, '..');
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
  const [area, name, owner] = file.split(sep);
  const campus = area === 'src' && name === 'sjtu';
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
    const [folder, module, target] = source.value.startsWith('.')
      ? relative(root, resolve(root, dirname(file), source.value)).split(sep)
      : source.value === '@dela/library'
        ? ['extensions', 'library']
        : [];
    if (folder === 'extensions' && (area !== 'extensions' || name !== module)) {
      console.error(
        `${file}:${source.loc?.start.line} 不能直接依赖可选扩展 ${module}，请由宿主按需装配。`,
      );
      process.exitCode = 1;
    }
    if (!campus || folder !== 'src' || module !== 'sjtu' || target === owner) return;
    if (owner === 'campus' || target === 'timetable') {
      console.error(
        `${file}:${source.loc?.start.line} 不能从 ${owner} 引用 ${target}，校园登录由 campus 提供。`,
      );
      process.exitCode = 1;
    }
  });
}
