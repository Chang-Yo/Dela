import { parseSync, traverse } from '@babel/core';
import type { Scanner } from '@tailwindcss/oxide';
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';

// Streamdown 用字符串描述 tailwind-merge 分组。只识别配置中的字面量位置，同名的样式仍要检查。
function mergeGroupPositions(content: string) {
  const positions = new Map<number, string>();
  if (!content.includes('conflictingClassGroups')) return positions;
  const ast = parseSync(content, { babelrc: false, configFile: false });
  if (!ast) return positions;
  traverse(ast, {
    ObjectProperty(property) {
      if (
        property.node.computed ||
        !property.get('key').isIdentifier({ name: 'conflictingClassGroups' })
      )
        return;
      const call = property.findParent((parent) => parent.isCallExpression());
      if (
        !call?.isCallExpression() ||
        !call.get('callee').referencesImport('tailwind-merge', 'extendTailwindMerge')
      )
        return;

      let groups = property.node.value;
      if (groups.type === 'Identifier') {
        const binding = property.scope.getBinding(groups.name);
        if (!binding?.constant || binding.references !== 1 || !binding.path.isVariableDeclarator())
          return;
        const init = binding.path.node.init;
        if (!init) return;
        groups = init;
      }
      if (groups.type !== 'ObjectExpression') return;
      for (const group of groups.properties) {
        if (
          group.type !== 'ObjectProperty' ||
          group.computed ||
          group.value.type !== 'ArrayExpression'
        )
          continue;
        for (const literal of [group.key, ...group.value.elements]) {
          if (literal?.type === 'StringLiteral' && literal.start != null)
            positions.set(literal.start + 1, literal.value);
        }
      }
    },
  });
  return positions;
}

export function unresolvedClasses(scanner: Scanner, missing: string[]): string[] {
  if (!missing.length) return [];
  const groups = new Set<string>();
  const used = new Set<string>();
  for (const file of scanner.scannedFiles) {
    const content = readFileSync(file, 'utf8');
    if (!missing.some((name) => content.includes(name))) continue;
    const extension = extname(file).slice(1);
    const positions = extension === 'js' ? mergeGroupPositions(content) : undefined;
    const occurrences = scanner.getCandidatesWithPositions({ content, extension });
    for (const { candidate, position } of occurrences) {
      if (positions?.get(position) === candidate) groups.add(candidate);
      else used.add(candidate);
    }
  }
  return missing.filter((name) => !groups.has(name) || used.has(name));
}
