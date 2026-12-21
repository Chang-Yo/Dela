import { expect, it } from 'vitest';
import {
  collapseSingleLine,
  countAsciiAndNonAscii,
  estimateCatalogTokens,
  estimateSchemaTokens,
  estimateTextTokens,
  normalizeSkillKey,
} from '../token-estimate';

it('按码点统计中英文和表情，目录按每三个 ASCII 字符估算一个 token', () => {
  expect(estimateTextTokens('')).toBe(0);
  expect(estimateCatalogTokens('')).toBe(0);
  expect(estimateTextTokens('abcde')).toBe(2);
  const text = 'read文件📁';
  expect(countAsciiAndNonAscii(text)).toEqual({ ascii: 4, nonAscii: 3 });
  expect(estimateTextTokens(text)).toBe(4);
  expect(estimateCatalogTokens(text)).toBe(5);
});

it('按实际发送的工具名称、说明与参数结构估算', () => {
  const tool = { name: 'read', description: '读取', parameters: { type: 'object' } };
  expect(estimateSchemaTokens(tool)).toBe(
    estimateTextTokens('{"name":"read","description":"读取","schema":{"type":"object"}}'),
  );
});

it('同一技能的命令前缀、大小写和全角写法共用一个键', () => {
  expect(normalizeSkillKey('  ///ＭＡＩＬ/Inbox  ')).toBe('mail/inbox');
  expect(normalizeSkillKey('／Alpha')).toBe('alpha');
  expect(normalizeSkillKey('／ ／Alpha')).toBe('alpha');
  for (const name of ['／Alpha', '／ ／Alpha', 'J\u030C']) {
    const key = normalizeSkillKey(name);
    expect(normalizeSkillKey(key)).toBe(key);
  }
});

it('只保留首个非空行，合并空白并为省略号留出一个完整码点', () => {
  expect(collapseSingleLine(' \r\n\t 读\t  文件  \r\n下一行')).toBe('读 文件');
  expect(collapseSingleLine(' \n\t')).toBe('');
  expect(collapseSingleLine('📁目录', 3)).toBe('📁目录');
  expect(collapseSingleLine('📁目录', 2)).toBe('📁…');
  expect(collapseSingleLine('a'.repeat(121))).toBe('a'.repeat(119) + '…');
});
