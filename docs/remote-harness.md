# 独立运行 Dela Harness

V4.3 桌面和 Linux 服务共用 [agentProtocol](../packages/harness/src/agent/protocol.ts)、Pi 工具和会话数据库代码。远程项目栏提供单独的试点入口。浏览文件仍走原来的 SSH 文件通道，普通聊天和旧会话保持原样。

## 先试用独立编辑器

运行 `pnpm dev:editor`，打开终端中的本机地址。编辑 `notes.md`，保存后停掉进程并重启。内容保存在 `packages/editor/.tools/notes.md`。该入口只读写这份样例，无需启动桌面或配置模型。`pnpm smoke:editor` 会将编辑器打包，在仓库外安装并验证类型、样式和草稿读取。

桌面和样例都使用 [TextDocument](../packages/editor/src/TextDocument.tsx)。使用 `@dela/editor` 时单独引入 `@dela/editor/style.css`，通过 `EditorProvider` 传入 [createDocumentDrafts](../packages/editor/src/drafts.ts) 返回的草稿状态。宿主读取时提供版本，保存时比较版本。文件被改过会保留草稿，可查看文件版本或复制草稿。明确重新载入才会丢弃草稿。PDF、Office 和标签页仍由桌面负责。

## 从桌面连接 Linux 项目

1. 使用已核实 SSH 主机指纹的独立低权限账号。项目须是主目录以外的目录或主目录的子目录，不能包含安装目录。支持 Linux x64 和 arm64 的 glibc 环境。使用文件副本试验，进程拥有该账号的文件与网络权限。
2. 开发环境先执行 `pnpm build:remote-harness`，桌面发行包已经包含运行依赖。在远程项目文件树上方选择「远程 Agent」，核对路径后点「连接并按需安装」。首次安装由本机从 npm 下载并校验对应架构的 Node，通过 SSH 传至 `~/.dela-agent`。服务器无需安装 npm。暂存目录内验证 SQLite、Pi 和 QuickJS 后才启动该版本。
3. 根据窗口提示在服务器单独配置模型，限制配置权限为 0600。点「刷新」后新建任务。关闭窗口或断开 SSH 不会取消任务，仍会写文件并消耗额度。重新连接可选择会话、刷新结果或停止正在执行的任务。出现连接错误时先检查已有任务，避免重复提交。
4. 连接会核对协议、运行包版本、项目路径和项目编号。已运行的旧进程不会被替换。确认任务结束并核实对应的服务进程后，用 SIGTERM 正常停止旧进程，再连接即可安装新版本。安装自检失败会保留原有版本和项目数据。进程崩溃恢复、完整工作台切换和老会话迁移另行处理。

连接记录在本机 `~/.dela/diagnostics/remote.jsonl`，只包含时间、阶段、耗时及错误类别。工具统计保留在远端项目数据目录的 `diagnostics` 中。本机的远程会话索引不提供离线阅读。

## 验证安装包

在仓库根目录使用 `.node-version` 指定的 Node 版本和项目声明的 pnpm 版本。

```sh
pnpm --filter @dela/harness... typecheck
pnpm smoke:harness
```

第二条命令会创建临时目录，只装刚打出的包和生产依赖，打开真实 SQLite，使用本机模拟模型跑两轮任务。预期看到“已重开会话、恢复子调用、撤销工具、取消并继续”和导出 13 条记录。调试时可用 `pnpm dev:harness --debug`。

Linux CI 使用临时 SSH 服务从空目录部署运行包，并让独立编辑器与远程任务修改同一份笔记。连接和服务器分别用临时密钥。测试会等两个客户端都退出才让模拟模型继续回答，随后从第三条连接检查文件修改、草稿冲突、历史、取消和本机索引。见 [CI 配置](../.github/workflows/test.yml)和[远程测试](../packages/harness/src/test/daemon.remote.test.ts)。

## 手动调试单项目进程

在仓库根目录执行以下命令生成安装包。

```sh
pnpm build:harness
pnpm --filter @dela/harness pack --pack-destination .tools
```

把生成的压缩包复制到可信 Linux 服务器上的空目录。在该目录中用同版本 Node 安装，保留 `node_modules`。先用模拟模型检查服务器上的 SQLite、Pi 和 QuickJS。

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
