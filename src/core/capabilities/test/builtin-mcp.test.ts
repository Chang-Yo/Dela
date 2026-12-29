import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configFilePath, updateConfigFile } from '../../config-files';
import { provideTestHostPorts } from '../../test/host-mock';
import {
  listMcpServers,
  publishBuiltinMcpServers,
  registerBuiltinMcp,
  updateMcpServer,
} from '../mcp';

const config = configFilePath('mcp.json');
const contents = () => readFileSync(config, 'utf8');

it('登记内置 MCP 时保留用户配置，只更新自己维护的入口，避免重复写入', async () => {
  for (const id of ['course', 'custom'])
    registerBuiltinMcp({ id, label: id, instructions: '', commands: {} });
  const external = { command: 'external', args: ['--local'], metadata: 'keep' };
  updateConfigFile('mcp.json', (file) => {
    file.custom = true;
    file.mcpServers = {
      'dela-custom': external,
      'dela-retired': { command: 'old', delaBuiltin: 'dela-retired' },
      other: external,
    };
  });
  publishBuiltinMcpServers();
  const first = JSON.parse(contents());
  expect(first.custom).toBe(true);
  expect(first.mcpServers).toEqual({
    'dela-custom': external,
    other: external,
    'dela-course': expect.objectContaining({
      command: process.execPath,
      env: expect.objectContaining({ ELECTRON_RUN_AS_NODE: '1' }),
    }),
  });
  expect(listMcpServers().filter((view) => view.id === 'dela-course')).toHaveLength(1);
  const compact = JSON.stringify(first);
  writeFileSync(config, compact);
  await updateMcpServer('dela-course', { enabled: false });
  publishBuiltinMcpServers();
  expect(contents()).toBe(compact);
  provideTestHostPorts({ paths: { storage: () => join(config, '..', 'new-storage') } });
  publishBuiltinMcpServers();
  expect(JSON.parse(contents()).mcpServers['dela-course'].env.DELA_STORAGE).toBe(
    join(config, '..', 'new-storage'),
  );
  expect(listMcpServers().find((view) => view.id === 'dela-course')?.enabled).toBe(false);
});

it('无效配置保留原文件，不阻断启动', () => {
  updateConfigFile('mcp.json', (file) => {
    file.mcpServers = [];
  });
  const invalid = contents();
  publishBuiltinMcpServers();
  expect(contents()).toBe(invalid);
  writeFileSync(config, '{');
  publishBuiltinMcpServers();
  expect(contents()).toBe('{');
});
