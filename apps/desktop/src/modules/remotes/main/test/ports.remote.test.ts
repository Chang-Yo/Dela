import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd(), getPath: () => process.cwd() },
  shell: { openExternal: vi.fn() },
}));

import { shell } from 'electron';
import { helperSession, closeHelper } from '@dela-agent/platform/remote/helper';
import { shellQuote } from '@dela-agent/platform/remote/transport';
import { closeAllPortTunnels, openRemotePort, remotePortsState } from '../ports';

it('真实网页通过 SSH 打开，预览隧道退出后可以重新打开', async () => {
  const target = { host: process.env.DELA_REMOTE_HOST!, keyPath: process.env.DELA_REMOTE_KEY };
  const controller = new AbortController();
  const script = [
    'from http.server import BaseHTTPRequestHandler, HTTPServer',
    'class Handler(BaseHTTPRequestHandler):',
    ' def do_GET(self):',
    '  self.send_response(200); self.end_headers(); self.wfile.write(b"Dela remote preview")',
    'server = HTTPServer(("127.0.0.1", 0), Handler)',
    'print(server.server_port, flush=True)',
    'server.serve_forever()',
  ].join('\n');
  let output = '';
  const running = helperSession(target).exec(`python3 -u -c ${shellQuote(script)}`, {
    cwd: '/tmp',
    signal: controller.signal,
    timeoutMs: 90_000,
    onData: (chunk) => {
      output += chunk.toString();
    },
  });
  const finished = running.catch(() => undefined);
  try {
    await vi.waitFor(() => expect(output).toMatch(/^\d+\n/), { timeout: 30_000 });
    const remotePort = Number(output.split('\n')[0]);
    const firstPort = await openRemotePort(target, remotePort);
    expect(
      await (
        await fetch(`http://127.0.0.1:${firstPort}`, { signal: AbortSignal.timeout(5000) })
      ).text(),
    ).toBe('Dela remote preview');
    expect(await openRemotePort(target, remotePort)).toBe(firstPort);
    const forward = `127.0.0.1:${firstPort}:127.0.0.1:${remotePort}`;
    if (process.platform === 'win32') {
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `Get-CimInstance Win32_Process -Filter "Name='ssh.exe' AND ParentProcessId=${process.pid}" | Where-Object { $_.CommandLine -like '*${forward}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`,
        ],
        { windowsHide: true },
      );
    } else {
      const lines = execFileSync('ps', ['-axo', 'pid=,ppid=,args='], { encoding: 'utf8' });
      for (const line of lines.split('\n')) {
        const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/);
        if (match && Number(match[2]) === process.pid && match[3]!.includes(forward))
          process.kill(Number(match[1]));
      }
    }
    await vi.waitFor(
      async () => {
        expect((await remotePortsState(target)).tunnels).toEqual([]);
      },
      { timeout: 10_000 },
    );
    const reopenedPort = await openRemotePort(target, remotePort);
    expect(shell.openExternal).toHaveBeenLastCalledWith(`http://127.0.0.1:${reopenedPort}`);
    expect(
      await (
        await fetch(`http://127.0.0.1:${reopenedPort}`, { signal: AbortSignal.timeout(5000) })
      ).text(),
    ).toBe('Dela remote preview');
  } finally {
    closeAllPortTunnels();
    controller.abort();
    await finished;
    closeHelper();
  }
});
