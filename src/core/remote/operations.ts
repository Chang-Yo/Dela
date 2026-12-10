/** 远程执行后端：文件、命令、搜索与后台命令都走远端 helper，不可用时报错而不退回一次性 ssh。
 * 参数已被宿主 node:path 解析成 Windows 形态，每个路径都必须先过 remotePath 还原。 */
import { randomBytes } from 'node:crypto';
import {
  helperSession,
  type HelperLocation,
  type HelperSearchRequest,
  type HelperSession,
} from './helper';
import { notifyRemoteChange } from './events';
import { syncRemoteWatch } from './watch';
import type { RemoteDirEntry, RemoteTarget } from './transport';

function session(target: RemoteTarget): HelperSession {
  syncRemoteWatch(target);
  return helperSession(target);
}

export function listRemoteDirectory(target: RemoteTarget, path: string): Promise<RemoteDirEntry[]> {
  return session(target).list(path);
}

export async function statRemoteFile(target: RemoteTarget, path: string): Promise<RemoteDirEntry> {
  const [stat] = await session(target).stat([path]);
  if (!stat?.exists) throw new Error(`远端文件不存在：${path}`);
  if (stat.directory) throw new Error(`这是目录，不是文件：${path}`);
  const name = path.slice(path.lastIndexOf('/') + 1);
  return {
    name,
    directory: false,
    size: stat.size,
    modifiedAt: stat.modifiedAt,
  };
}

export function readRemoteRange(
  target: RemoteTarget,
  path: string,
  offset: number,
  length: number,
): Promise<Buffer> {
  return session(target).readFileRange(path, offset, length);
}

export function writeRemoteFile(
  target: RemoteTarget,
  path: string,
  content: Buffer,
): Promise<void> {
  return session(target).writeFile(path, content);
}

export async function makeRemoteDirectory(target: RemoteTarget, path: string): Promise<void> {
  await session(target).mkdir(path);
  notifyRemoteChange(parentOf(path));
}

export function locateRemote(target: RemoteTarget, path: string): Promise<HelperLocation> {
  return session(target).locate(path);
}

export function remotePath(value: string): string {
  const windows = /^(?:[a-z]:[\\/]|\\)/i.test(value);
  let path = windows ? value.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '') : value;
  path = path.replace(/\/{2,}/g, '/');
  if (!path.startsWith('/')) path = '/' + path;
  return path.length > 1 ? path.replace(/\/+$/, '') || '/' : path;
}

export interface RemoteRunOutcome {
  status: 'completed' | 'failed' | 'stopped';
  exitCode?: number | null;
  error?: string;
}

const imageMime: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
};

const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';

export type RemoteBackend = ReturnType<typeof remoteBackend>;

export function remoteBackend(target: RemoteTarget) {
  const remote = () => session(target);

  const statOne = async (path: string) => (await remote().stat([path]))[0];

  const read = {
    readFile: (absolutePath: string) => remote().readFile(remotePath(absolutePath)),
    access: async (absolutePath: string) => {
      const path = remotePath(absolutePath);
      const stat = await statOne(path);
      if (!stat?.exists || !stat.readable) throw new Error(`File not found or unreadable: ${path}`);
    },
    detectImageMimeType: (absolutePath: string) => {
      const match = /\.[A-Za-z0-9]+$/.exec(remotePath(absolutePath));
      return Promise.resolve(match ? (imageMime[match[0].toLowerCase()] ?? null) : null);
    },
  };

  const write = {
    writeFile: async (absolutePath: string, content: string) => {
      const path = remotePath(absolutePath);
      await remote().writeFile(path, content);
      // 写完就通知目录树：watch 只盯展开的目录，新建的子目录要靠这一下才出现。
      notifyRemoteChange(parentOf(path));
    },
    // Pi 在 writeFile 之前会单独调一次 mkdir；helper 的写入自己就建父目录。
    mkdir: async (dir: string) => {
      void dir;
    },
  };

  const bash = {
    exec: async (
      command: string,
      cwd: string,
      options: {
        onData: (data: Buffer) => void;
        signal?: AbortSignal;
        timeout?: number;
        env?: NodeJS.ProcessEnv;
      },
    ) => {
      // 只转发 Pi 的 PI_* 会话变量：把宿主整个环境变量搬到远端既无必要，也会外泄本地信息。
      const forwarded = Object.fromEntries(
        Object.entries(options.env ?? {})
          .filter(([key]) => key.startsWith('PI_'))
          .map(([key, value]) => [key, String(value)]),
      );
      const remoteCwd = remotePath(cwd);
      const result = await remote().exec(command, {
        cwd: remoteCwd,
        signal: options.signal,
        timeoutMs: options.timeout ? options.timeout * 1000 : undefined,
        env: forwarded,
        onData: options.onData,
      });
      if (result.lost > 0)
        options.onData(
          Buffer.from(`\n[${result.lost} bytes of output were lost while disconnected]\n`, 'utf8'),
        );
      // 命令可能建目录或改文件（mkdir、git clone 都走 bash）：以 cwd 为界让目录树重读。
      notifyRemoteChange(remoteCwd);
      if (options.signal?.aborted) throw new Error('aborted');
      if (result.state === 'timeout') throw new Error(`timeout:${options.timeout ?? 120}`);
      return { exitCode: result.code };
    },
  };

  const find = {
    exists: async (absolutePath: string) =>
      Boolean((await statOne(remotePath(absolutePath)))?.exists),
    glob: async (
      pattern: string,
      searchPath: string,
      options: { ignore: string[]; limit: number },
    ) => (await remote().glob(remotePath(searchPath), pattern, options.limit)).files,
  };

  const search = (request: HelperSearchRequest, signal?: AbortSignal) =>
    remote().search({ ...request, path: remotePath(request.path) }, signal);

  /** 后台命令：signal 不交给 exec，停止时显式取消并等 helper 报回结束，退出应用时远端不留野进程。 */
  const runInBackground = async (
    command: string,
    cwd: string,
    options: {
      signal: AbortSignal;
      timeout?: number;
      onData: (chunk: Buffer) => void;
    },
  ): Promise<RemoteRunOutcome> => {
    const { signal, timeout, onData } = options;
    const helper = remote();
    const id = randomBytes(12).toString('hex');
    const cancel = () => void helper.cancelTask(id).catch(() => {});
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const result = await helper.exec(command, {
        id,
        cwd,
        timeoutMs: timeout ? timeout * 1000 : undefined,
        onData,
      });
      if (result.lost > 0)
        onData(
          Buffer.from(`\n[${result.lost} bytes of output were lost while disconnected]\n`, 'utf8'),
        );
      notifyRemoteChange(cwd);
      if (result.state === 'timeout')
        return { status: 'failed', error: `Timed out after ${timeout} seconds.` };
      if (result.state === 'cancelled') return { status: 'stopped' };
      return {
        status: result.code === 0 ? 'completed' : 'failed',
        exitCode: result.code,
      };
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  };

  return {
    read,
    write,
    edit: { ...read, writeFile: write.writeFile },
    bash,
    listDirectory: (path: string, signal?: AbortSignal) => remote().list(remotePath(path), signal),
    find,
    search,
    runInBackground,
  };
}
