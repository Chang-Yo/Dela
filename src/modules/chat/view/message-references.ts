import type { AllowElement } from 'streamdown';
import type { ChatReference } from './drafts';
import { matchReferenceTokens } from './reference-tokens';

type Children = Parameters<AllowElement>[0]['children'];

export function inlineMessageReferences(options: ChatReference[]) {
  function replace(children: Children): Children {
    return children.flatMap((child): Children => {
      if (child.type === 'element' && !['pre', 'code', 'a'].includes(child.tagName))
        return [{ ...child, children: replace(child.children) }];
      if (child.type !== 'text') return [child];
      const result: Children = [];
      let offset = 0;
      for (const { start, end, ref } of matchReferenceTokens(child.value, options)) {
        result.push({ type: 'text', value: child.value.slice(offset, start) });
        result.push({
          type: 'element',
          tagName: 'dela-inline-reference',
          properties: {
            'data-reference': options.indexOf(ref),
            title: ref.key,
            'data-kind': ref.session ? 'session' : 'file',
          },
          children: [
            {
              type: 'text',
              value: ref.session ? ref.title : ref.title.split(/[\\/]/).at(-1) || ref.title,
            },
          ],
        });
        offset = end;
      }
      result.push({ type: 'text', value: child.value.slice(offset) });
      return result;
    });
  }
  return () => (root: { children: Children }) => {
    root.children = replace(root.children);
  };
}
