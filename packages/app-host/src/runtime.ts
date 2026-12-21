import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { channel } from '@dela-agent/sdk/channel';
import type { ActiveApp } from './index.js';

interface Output {
  onStdout: (chunk: Uint8Array) => void;
  onStderr: (chunk: Uint8Array) => void;
}

function launch(app: ActiveApp, entry: string, args: string[], ipc: boolean) {
  app.signal.throwIfAborted();
  if (!app.files.has(entry)) throw new Error('找不到应用入口');
  const env: NodeJS.ProcessEnv = { ELECTRON_RUN_AS_NODE: '1' };
  for (const key of [
    'PATH',
    'SystemRoot',
    'SystemDrive',
    'TEMP',
    'TMP',
    'TMPDIR',
    'LANG',
    'HOME',
    'USERPROFILE',
    'PATHEXT',
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const child = spawn(process.execPath, [join(app.directory, entry), ...args], {
    cwd: app.directory,
    windowsHide: true,
    env,
    stdio: ipc ? ['pipe', 'pipe', 'pipe', 'ipc'] : 'pipe',
  });
  const stop = () => {
    if (child.connected) child.disconnect();
    child.kill();
  };
  app.signal.addEventListener('abort', stop, { once: true });
  child.once('close', () => app.signal.removeEventListener('abort', stop));
  child.stdin?.on('error', () => child.kill());
  return child;
}

function pipe(child: ChildProcess, output: Output) {
  child.stdout!.on('data', output.onStdout);
  child.stderr!.on('data', output.onStderr);
  const exited = new Promise<void>((resolve) => {
    child.once('error', () => resolve());
    child.once('close', () => resolve());
    if (child.exitCode !== null || child.signalCode !== null) resolve();
  });
  return {
    write(data: string | Uint8Array) {
      child.stdin!.write(data);
    },
    closeStdin() {
      child.stdin!.end();
    },
    close() {
      child.kill();
    },
    exited,
  };
}

export function openPipe(app: ActiveApp, entry: string, args: string[], output: Output) {
  return pipe(launch(app, entry, args, false), output);
}

export class AppProcess {
  private current?: ReturnType<AppProcess['start']>;
  constructor(
    private readonly app: ActiveApp,
    private readonly request: (method: string, input: unknown) => unknown,
    private readonly publish: (topic: string, value: unknown) => void,
  ) {}

  private start() {
    const { manifest, signal, grants } = this.app;
    if (!manifest.runtime) throw new Error('此应用没有后端');
    const child = launch(this.app, manifest.runtime.entry, [], true);
    const rpc = channel(
      (message) => {
        if (child.connected) child.send(message, () => {});
      },
      (method, input) => {
        signal.throwIfAborted();
        if (method === 'app.identity')
          return {
            id: manifest.id,
            version: manifest.version,
            name: manifest.name,
            permissions: grants,
          };
        return this.request(method, input);
      },
      (topic, value) => {
        if (!signal.aborted) this.publish(topic, value);
      },
    );
    child.on('message', rpc.receive);
    child.stderr!.resume();
    if (!manifest.contributes.mcpServers.some((m) => 'managed' in m)) child.stdout!.resume();
    const closed = () => {
      rpc.close();
      if (this.current?.child === child) this.current = undefined;
    };
    child.on('error', closed);
    child.on('close', closed);
    child.on('disconnect', () => {
      closed();
      if (child.exitCode === null) child.kill();
    });
    return { child, rpc };
  }

  call<T = unknown>(method: string, input?: unknown) {
    this.app.signal.throwIfAborted();
    const { rpc } = (this.current ??= this.start());
    return rpc.call<T>(method, input);
  }

  open(output: Output) {
    this.app.signal.throwIfAborted();
    const { child } = (this.current ??= this.start());
    return pipe(child, output);
  }
}
