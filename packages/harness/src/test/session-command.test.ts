import { expect, it } from 'vitest';
import { parseSessionCommand } from '@dela-agent/platform/protocol/agent';

it('recognizes session commands and keeps multiline arguments', () => {
  expect(parseSessionCommand('/compact')).toEqual({ name: 'compact', args: '' });
  expect(parseSessionCommand('  /compact 保留结论\n以及待办  ')).toEqual({
    name: 'compact',
    args: '保留结论\n以及待办',
  });
  expect(parseSessionCommand('/name\t课程周报')).toEqual({ name: 'name', args: '课程周报' });
  expect(parseSessionCommand('/compactor')).toBeNull();
  expect(parseSessionCommand('/Compact')).toBeNull();
  expect(parseSessionCommand('请 /compact')).toBeNull();
  expect(parseSessionCommand('/skill:review')).toBeNull();
});
