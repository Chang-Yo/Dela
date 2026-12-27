import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { setBuiltinCapabilities } from '../../capabilities/tools';
import { hostPorts } from '../../ports';
import { provideTestHostPorts } from '../../test/host-mock';
import { reply, startMockModel, stopMockModel } from '../../test/mock-model';
import { agentEnvironment } from '../environment';
import { loadPi, openPiSession } from '../pi';
import { mockFrames } from './mock-openai-server';

it('原会话可关闭再开启浏览器读取，无评注也能列出标签', async () => {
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
      setBuiltinCapabilities(['browser_read'], enabled);
      const { session, refreshContext } = await openPiSession({
        ...(await agentEnvironment().sessionOptions(null, cwd)),
        cwd,
        inMemory: history,
        selection: { provider, model: 'mock-model', effort: null },
      });
      try {
        await refreshContext();
        expect(session.getActiveToolNames().includes('browser_read')).toBe(enabled);
        if (enabled)
          server.enqueue({
            kind: 'sse',
            frames: [
              mockFrames.toolCallDelta({
                index: 0,
                id: 'list-' + server.requests.length,
                name: 'browser_read',
                arguments: '{}',
              }),
              mockFrames.finishFrame('tool_calls'),
            ],
          });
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
