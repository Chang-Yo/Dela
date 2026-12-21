# 独立运行 Dela Harness

V4.2 提供开发者试点。桌面和 Linux 服务共用 [agentProtocol](../packages/harness/src/agent/protocol.ts)、同一套 Pi 工具和会话数据库代码。当前桌面远程项目仍使用原有的 SSH 文件功能。本文的新进程需要单独启动，工作台切换和旧会话迁移留给下一阶段。

## 验证安装包

在仓库根目录使用 `.node-version` 指定的 Node 版本和项目声明的 pnpm 版本。

```sh
pnpm --filter @dela/harness... typecheck
pnpm smoke:harness
```

第二条命令会创建临时目录，只装刚打出的包和生产依赖，打开真实 SQLite，使用本机模拟模型跑两轮任务。预期看到“已重开会话、恢复子调用、撤销工具、取消并继续”和导出 13 条记录。调试时可用 `pnpm dev:harness --debug`。

Linux CI 在同一任务里启动只监听回环地址的临时 SSH 服务。连接和服务器分别用临时密钥。测试会等两个客户端都退出才让模拟模型继续回答，随后从第三条连接检查文件修改、历史、取消和本机索引。见 [CI 配置](../.github/workflows/test.yml)和[远程测试](../packages/harness/src/test/daemon.remote.test.ts)。

## Linux 单项目试点

在仓库根目录执行以下命令生成安装包。

```sh
pnpm build:harness
pnpm --filter @dela/harness pack --pack-destination .tools
```

把生成的 `.tgz` 单独复制到可信 Linux x64 服务器上的空目录。在该目录中用同版本 Node 安装，保留 `node_modules`。先用模拟模型检查服务器上的 SQLite、Pi 和 QuickJS。

```sh
npm install ./dela-harness-4.2.0-dev.0.tgz
./node_modules/.bin/dela-harness-demo --demo
```

为每个项目指定独立目录。示例假定项目已位于 `$HOME/notes`，项目和数据目录不能互相包含。首次启动时将路径和生成的项目编号写入数据目录，以后使用其他路径会拒绝启动。

```sh
data="$HOME/.local/share/dela/notes"
mkdir -p -m 700 "$data"
./node_modules/.bin/dela-harness serve --data "$data" --project "$HOME/notes"
```

显示 `Dela Harness ready` 后可以接入。正式试用时由服务器的用户服务管理器运行上述命令，使用绝对路径并确保服务环境能找到 Node。直接在 SSH 终端前台启动的进程可能随终端退出。关闭客户端只结束 `attach`，向 `serve` 发送 SIGTERM 才会停止运行中的任务。暂不提供服务器意外退出后的自动续跑。

服务端模型配置位于 `$data/home/.dela/config.json`，格式见 [llm-config.ts](../packages/harness/src/agent/llm-config.ts)。在服务器上单独配置，限制文件权限为 0600，使用有额度限制的专用密钥。电脑无需传送配置文件。没有可用模型时，创建会话可检查返回的 `configured`。

## 接入与存储边界

[连接函数](../packages/platform/src/remote/harness.ts)通过 OpenSSH 启动远端的 `dela-harness attach --data DIR`，转发到当前用户数据目录下的 Unix 套接字。无需开放额外 TCP 端口。主机指纹须先经独立渠道核实并记录。客户端与服务端协议版本一致后才能调用会话功能。

```ts
import { connectRemoteHarness } from '@dela/platform/remote/harness';

const remote = await connectRemoteHarness({
  target: { host: 'study-server' },
  executable: '/home/student/runtime/node_modules/.bin/dela-harness',
  data: '/home/student/.local/share/dela/notes',
  indexDirectory: './remote-index',
  onEvent(channel) {
    console.log(channel);
  },
});
try {
  const sessions = await remote.list();
  const chat = sessions[0] ? await remote.open(sessions[0].id) : await remote.create();
  console.log(chat.sessionId, chat.running, chat.configured);
} finally {
  await remote.close();
}
```

- 服务器保存会话、模型设置、运行记录、诊断日志与项目文件。模型调用和工具执行都在服务器完成。客户端断开后，任务仍可能产生费用和写入文件。
- 客户端只写入项目编号、会话编号、最后观测到的状态和时间。标题、正文、工具输出只在连接期间供调用方使用。断开后调用方应清空内存里的会话内容。首版没有离线阅读。
- 断线时 `ask` 的本地等待会失败。重新连接后用 `open` 查看快照，避免重发同一请求。显式 `cancel` 才会请求停止。
- 当前仅支持可信的单用户环境。项目目录是默认工作目录，工具仍拥有运行账号可用的文件和网络权限。请用独立低权限账号和测试资料。连接本机套接字等于获得该进程的工具调用能力。拒绝使用其他用户所有或组内、其他用户可访问的数据目录。

旧版远程文件回归仍按贡献指南运行。使用专用测试环境时可同时设置 `DELA_REMOTE_HOST`、`DELA_REMOTE_KEY`、`DELA_REMOTE_PORT` 和 `DELA_REMOTE_KNOWN_HOSTS`。最后一项指向已核实的主机公钥文件，测试将使用独立配置并严格核验指纹。
