// CI 在临时副本里去掉校园模块，再构建和启动剩余应用。
import { transformSync, type PluginObj } from '@babel/core';
import { readFileSync, writeFileSync } from 'node:fs';

for (const file of ['src/app/modules.ts', 'src/app/views.ts']) {
  const names = new Set<string>();
  const result = transformSync(readFileSync(file, 'utf8'), {
    configFile: false,
    babelrc: false,
    parserOpts: { plugins: ['typescript'] },
    plugins: [
      (): PluginObj => ({
        visitor: {
          Program(program) {
            for (const statement of program.get('body')) {
              if (
                !statement.isImportDeclaration() ||
                !statement.node.source.value.startsWith('../sjtu/')
              )
                continue;
              for (const binding of statement.node.specifiers) names.add(binding.local.name);
              statement.remove();
            }
          },
          ArrayExpression(array) {
            for (const item of array.get('elements')) {
              if (item.isIdentifier() && names.has(item.node.name)) item.remove();
            }
          },
        },
      }),
    ],
  });
  if (!names.size || !result?.code) throw new Error(file + ' 里没有找到交大模块');
  writeFileSync(file, result.code + '\n');
  console.log(file + '：去掉 ' + [...names].join('、'));
}
