// 校园登录独立于各项业务。课表可以单独移除，其他交大模块不能引用它。
import { parseSync, traverse } from '@babel/core';
import { globSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';

const root = resolve(import.meta.dirname, '../src/sjtu');
for (const file of globSync('**/*.{ts,tsx}', { cwd: root })) {
  const owner = file.split(sep)[0];
  const ast = parseSync(readFileSync(resolve(root, file), 'utf8'), {
    configFile: false,
    babelrc: false,
    parserOpts: {
      plugins: file.endsWith('.tsx') ? ['typescript', 'jsx'] : ['typescript'],
      createImportExpressions: true,
    },
  });
  if (!ast) throw new Error(`无法解析 src/sjtu/${file}`);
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
    if (source?.type !== 'StringLiteral' || !source.value.startsWith('.')) return;
    const target = relative(root, resolve(root, dirname(file), source.value)).split(sep)[0];
    if (target === '..' || target === owner) return;
    if (owner === 'campus' || target === 'timetable') {
      console.error(
        `src/sjtu/${file}:${source.loc?.start.line} 不能从 ${owner} 引用 ${target}，校园登录由 campus 提供。`,
      );
      process.exitCode = 1;
    }
  });
}
