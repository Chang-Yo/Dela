// 只有用户明确连接远程 Agent 时调用。普通目录浏览和文件读写仍只使用 helper。
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { connectRemoteHarness } from './harness';
import { exec, shellQuote, sshErrorMessage, type RemoteTarget } from './transport';

// 与 .node-version 一起升级。摘要来自对应版本 npm 包的 dist.integrity。
const nodeVersion = '24.24.0';
const hashes = {
  x64: 'xYN4A7XAcYxmqIBttSk7fqc+bJzsZoID7vOkRt0Q15P21Sjc9NdoOQWk94YYs8LQNaCUhN7P0Kz0quC7Q6+/TA==',
  arm64: 'pxQg6NSyNSbDkc/kp1M+AiVWL5piml+GwA7qVlho/cwdJ/7EHbxWGlyM4rnaDtsSN6opRIRQb3mt0tzoslDotQ==',
};
const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

async function downloadNode(arch: keyof typeof hashes) {
  const pkg = 'node-linux-' + arch;
  const response = await fetch(
    'https://registry.npmjs.org/' + pkg + '/-/' + pkg + '-' + nodeVersion + '.tgz',
    { signal: AbortSignal.timeout(120000) },
  );
  if (!response.ok) throw new Error('下载 Linux Node 失败，请检查网络后重试');
  const body = Buffer.from(await response.arrayBuffer());
  if (createHash('sha512').update(body).digest('base64') !== hashes[arch])
    throw new Error('Node 安装包校验失败');
  return body;
}

type Stage = 'probe' | 'install' | 'upgrade' | 'start' | 'reuse' | 'connect' | 'reconnect';
type Failure = 'ssh' | 'platform' | 'identity' | 'download' | 'integrity' | 'runtime' | 'version';
export type RemoteMetric = { stage: Stage; durationMs: number; error?: Failure };

export async function prepareRemoteHarness(options: {
  target: RemoteTarget;
  project: string;
  archive: string;
  indexDirectory: string;
  knownHosts?: string;
  onDisconnect?: () => void;
  onEvent?: Parameters<typeof connectRemoteHarness>[0]['onEvent'];
  record?: (metric: RemoteMetric) => void;
}) {
  let stage: Stage = 'probe';
  let failure: Failure = 'ssh';
  let since = performance.now();
  function measure(next?: Stage) {
    const now = performance.now();
    options.record?.({
      stage,
      durationMs: Math.round(now - since),
      ...(!next && { error: failure }),
    });
    if (next) stage = next;
    since = now;
  }
  const run = async (command: string, stdin?: Buffer) => {
    const result = await exec(options.target, command, {
      knownHosts: options.knownHosts,
      strictHostKey: true,
      stdin,
      timeoutMs: stdin ? 300000 : 45000,
    });
    if (result.code !== 0) {
      if (result.code === 255) failure = 'ssh';
      throw new Error(sshErrorMessage(result));
    }
    return result.stdout.toString().replace(/\n$/, '');
  };
  try {
    if (!/^\/[^\r\n\0]+$/.test(options.project)) throw new Error('需要绝对项目路径');
    const probe = await run(`set -eu
cd -- ${shellQuote(options.project)}
printf '%s\n' "$(uname -s)" "$(uname -m)" "$(cd -- "$HOME" && pwd -P)" "$(pwd -P)"
`);
    failure = 'platform';
    const [system, machine, home, project, ...extra] = probe.split('\n');
    const arch = machine === 'x86_64' ? 'x64' : machine === 'aarch64' ? 'arm64' : null;
    if (system !== 'Linux' || !arch) throw new Error('远程 Agent 需要 Linux x64 或 arm64');
    if (
      !home?.startsWith('/') ||
      !project?.startsWith('/') ||
      extra.length ||
      project === '/' ||
      home === project ||
      home.startsWith(project + '/')
    )
      throw new Error('请为项目选择独立目录');
    const root = home + '/.dela-agent';
    const data = root + '/projects/' + digest(project).slice(0, 20);
    if (
      project === root ||
      project.startsWith(root + '/') ||
      Buffer.byteLength(data + '/agent.sock') > 107
    )
      throw new Error('远程项目与安装目录重叠或路径过长');
    const pin = join(options.indexDirectory, 'project-id');
    const expected = existsSync(pin) ? z.uuid().parse(readFileSync(pin, 'utf8')) : undefined;
    if (!existsSync(options.archive))
      throw new Error('缺少远程运行包，开发环境请先执行 pnpm build:remote-harness');
    const archive = readFileSync(options.archive);
    const checksum = digest(archive);
    const build = digest(checksum + hashes[arch]);
    const executable = root + '/versions/' + build + '/dela-harness';
    const setup = `set -eu
umask 077
cd -- "$HOME"
root=${shellQuote(root)}
data=${shellQuote(data)}
release="$root/versions/${build}"
for cmd in tar sha256sum flock setsid nohup head mktemp df; do
  command -v "$cmd" >/dev/null || { echo "缺少 $cmd" >&2; exit 1; }
done
for dir in "$root" "$root/versions" "$root/projects" "$data"; do
  if [ ! -e "$dir" ]; then mkdir -p -m 700 -- "$dir"; fi
  [ ! -L "$dir" ] && [ "$(stat -c '%u:%a' -- "$dir")" = "$(id -u):700" ] || { echo '安装目录必须为本人独占的 0700 目录' >&2; exit 1; }
done
exec 9>"$root/install.lock"
flock -w 30 9
`;
    const state = await run(
      setup +
        `if [ -S "$data/agent.sock" ] && [ -x "$release/dela-harness" ]; then
  "$release/dela-harness" probe --data "$data"
fi
if [ -S "$data/agent.sock" ]; then
  if [ -x "$release/dela-harness" ]; then echo reuse; else echo incompatible; fi
elif [ -x "$release/dela-harness" ]; then echo start
elif [ -f "$data/project.json" ]; then echo upgrade
else echo install; fi`,
    );
    if (state === 'incompatible') {
      measure('upgrade');
      failure = 'version';
      throw new Error('旧版本远程进程仍在运行，请确认任务完成后停止旧进程再升级');
    }
    if (state !== 'start' && state !== 'install' && state !== 'upgrade' && state !== 'reuse')
      throw new Error('无法识别远程进程状态');
    measure(state);
    failure = 'identity';
    if (expected && state === 'install') throw new Error('服务器缺少已绑定的项目，已停止安装');
    if (state === 'install' || state === 'upgrade') {
      failure = 'download';
      const node = await downloadNode(arch);
      failure = 'integrity';
      await run(
        setup +
          `space=$(df -Pk "$root" | awk 'END {print $4}')
[ "$space" -ge 786432 ] || { echo '远端可用空间不足 768 MiB' >&2; exit 1; }
work=$(mktemp -d "$root/versions/.install.XXXXXXXX")
case "$work" in "$root"/versions/.install.????????) ;; *) exit 1 ;; esac
trap 'rm -rf -- "$work"' EXIT
cd -- "$work"
head -c ${archive.length} > runtime.tgz
cat > node.tgz
printf '%s\n' '${checksum}  runtime.tgz' '${digest(node)}  node.tgz' | sha256sum -c - >/dev/null
if [ -x "$release/dela-harness" ]; then exit 0; fi
mkdir package
tar -xzf runtime.tgz -C package
tar -xzf node.tgz --strip-components=1 -C package package/bin/node
tar -xOzf node.tgz package/LICENSE > package/NODE-LICENSE
chmod 700 package/bin/node package/dela-harness
HOME="$work" package/dela-harness self-test --data "$work/check"
mv -T -- package "$release"
`,
        Buffer.concat([archive, node]),
      );
      measure('start');
    }
    if (state !== 'reuse') {
      failure = 'runtime';
      await run(
        setup +
          `if [ -S "$data/agent.sock" ]; then exit 0; fi
export DELA_HARNESS_BUILD=${build}
export DELA_EXPECTED_PROJECT=${shellQuote(expected ?? '')}
setsid nohup "$release/dela-harness" serve --data "$data" --project ${shellQuote(project)} </dev/null >/dev/null 2>&1 9>&- &
pid=$!
i=0
until [ -S "$data/agent.sock" ]; do
  i=$((i+1))
  if [ "$i" -gt 200 ] || ! kill -0 "$pid" 2>/dev/null; then echo '启动远程 Agent 失败，请检查项目和配置' >&2; exit 1; fi
  sleep 0.1
done
printf '%s\n' "$pid" > "$data/agent.pid"`,
      );
    }
    measure(expected ? 'reconnect' : 'connect');
    failure = 'identity';
    const client = await connectRemoteHarness({
      ...options,
      executable,
      data,
      expected: { projectPath: project, projectId: expected, build },
    });
    try {
      if (!expected) {
        mkdirSync(options.indexDirectory, { recursive: true, mode: 0o700 });
        writeFileSync(pin, client.projectId, { flag: 'wx', mode: 0o600 });
      }
      measure('connect');
      return { client, data, reused: state === 'reuse' };
    } catch (error) {
      await client.close();
      throw error;
    }
  } catch (error) {
    measure();
    throw error;
  }
}
