import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { setBuiltinCapabilities } from '../../capabilities/tools';
import { hostPorts } from '../../ports';
import { provideTestHostPorts } from '../../test/host-mock';
import { reply, startMockModel, stopMockModel, toolCall } from '../../test/mock-model';
import { agentEnvironment } from '../environment';
import { loadPi, openPiSession } from '../pi';

it('原会话可关闭再开启浏览器和文档读取，无评注也能列出标签', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'dela-browser-read-'));
  const mock = await startMockModel();
  const { server, db, provider } = mock;
  const readBrowser = vi.fn(async () => ({ tabs: [] }));
  provideTestHostPorts({
    paths: { userData: () => cwd, home: () => cwd },
    database: () => db,
    desktop: { ...hostPorts().desktop, readBrowser },
  });
  try {
    const history = (await loadPi()).SessionManager.inMemory(cwd);
    for (const enabled of [true, false, true]) {
      setBuiltinCapabilities(['browser_read', 'read_document'], enabled);
      const { session, refreshContext } = await openPiSession({
        ...(await agentEnvironment().sessionOptions(null, cwd)),
        cwd,
        inMemory: history,
        selection: { provider, model: 'mock-model', effort: null },
      });
      try {
        await refreshContext();
        expect(session.getActiveToolNames().sort()).toEqual(
          [
            'read_skills',
            'run_code',
            'tool_search',
            ...(enabled ? ['browser_read', 'read_document'] : []),
          ].sort(),
        );
        if (enabled) server.enqueue(toolCall('browser_read', {}));
        server.enqueue(reply('完成'));
        await session.prompt('查看已打开的网页');
      } finally {
        session.dispose();
      }
    }
    expect(readBrowser).toHaveBeenCalledTimes(2);
    expect(readBrowser).toHaveBeenCalledWith({});
  } finally {
    await stopMockModel(mock, cwd);
  }
}, 30_000);
