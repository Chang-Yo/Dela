// CI 在临时副本里去掉校园模块（交大与交医），再构建和启动剩余应用。
import { transformSync } from '@babel/core';
import { readFileSync, writeFileSync } from 'node:fs';

const campusImport = /^\.\.\/(?:sjtu|shsmu)\//;

for (const file of ['src/app/modules.ts', 'src/app/views.ts']) {
  const names = new Set<string>();
  const result = transformSync(readFileSync(file, 'utf8'), {
    configFile: false,
    babelrc: false,
    parserOpts: { plugins: ['typescript'] },
    plugins: [
      () => ({
        visitor: {
          Program(program) {
            for (const statement of program.get('body')) {
              if (
                !statement.isImportDeclaration() ||
                !campusImport.test(statement.node.source.value)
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
  if (!names.size || !result?.code) throw new Error(file + ' 里没有找到校园模块');
  writeFileSync(file, result.code + '\n');
  console.log(file + '：去掉 ' + [...names].join('、'));
}
