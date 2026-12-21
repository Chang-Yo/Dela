# 独立运行 Dela Harness

V4.4 的本地项目和远程项目都在普通工作台里聊天。桌面和 Linux 服务共用 [agentProtocol](../packages/harness/src/agent/protocol.ts)、Pi 工具和[数据库结构](../packages/harness/src/data/schema.ts)。远端独立进程使用随 Node 24 安装的 SQLite。这样在系统 C++ 运行库较旧的机器上也可以启动。桌面继续使用原有数据库驱动。

## 先试用独立编辑器

运行 `pnpm dev:editor`，打开终端中的本机地址。编辑 `notes.md`，保存后停掉进程并重启。内容保存在 `packages/editor/.tools/notes.md`。该入口只读写这份样例，无需启动桌面或配置模型。`pnpm smoke:editor` 会将编辑器打包，在仓库外安装并验证类型、样式和草稿读取。

桌面和样例都使用 [TextDocument](../packages/editor/src/TextDocument.tsx)。使用 `@dela/editor` 时单独引入 `@dela/editor/style.css`，通过 `EditorProvider` 传入 [createDocumentDrafts](../packages/editor/src/drafts.ts) 返回的草稿状态。宿主读取时提供版本，保存时比较版本。文件被改过会保留草稿，可查看文件版本或复制草稿。明确重新载入才会丢弃草稿。PDF、Office 和标签页仍由桌面负责。

[工作台扩展](../src/app/renderer/extensions/document-agent.ts)负责把 PDF 选区交给聊天模块，并让聊天回复可以写入随记。设置环境变量 `VITE_DELA_DOCUMENT_AGENT=off` 后重新启动开发环境，可验证没有这两项操作时的阅读、复制、高亮与普通聊天。共用的 Markdown 渲染在 `@dela/markdown`，编辑器和聊天各自使用。`pnpm lint` 会检查两个方向的直接依赖。

## 从桌面连接 Linux 项目

1. 使用已经核实 SSH 主机指纹的独立低权限账号。需要 Linux x64 或 arm64、glibc、`/bin/bash` 以及至少 768 MiB 的可用空间。项目目录不能包含主目录或与安装目录重叠。请先用测试资料。
2. 开发环境先执行 `pnpm build:remote-harness`。打开远程项目，从标签组菜单选择「新增会话」，或从文件树上方的「远程 Agent」进入。核对项目目录并确认连接。单纯浏览文件不会安装 Agent。
3. 首次连接时桌面下载并校验目标架构的 Node，通过 SSH 上传到 `~/.dela-agent`。服务器自检 SQLite、Pi 和 QuickJS 后启动进程。服务器无需安装 npm。若尚未配置模型，按连接面板显示的路径在服务器配置，限制文件权限为 0600，然后断开并重连。
4. 在普通对话页发送任务。可以引用项目文件、切换服务器模型、查看本轮文件改动和停止执行。远端调用 Bash 工具时会显示原命令，选择「允许这一次」或「拒绝」。断开不会自动批准命令。编辑、写文件及其他工具仍按原有规则运行。授权按钮无法限制账号的文件和网络权限。
5. 从聊天标题栏断开后，剩余任务在服务器继续，未发送的聊天草稿会清除。离线列表显示会话编号和最后一次状态。点击「重新连接」恢复服务器上的记录和待确认命令。服务器进程如果意外退出，重连会尝试重新启动。上次未完成的任务显示为中断，请核对可能已写入的文件。
6. 本机只核对已绑定的服务器项目编号、路径、协议和运行包版本。服务仍在运行时不会替换版本。要升级，先确认任务结束并核实对应进程，再向该进程发送 SIGTERM。新版本首次打开远程数据库会新增 `remote_requests` 回执表，旧进程可能拒绝打开新版数据，升级前请备份整个服务端项目数据目录。

[连接时的对话](./images/remote-agent-online.png)和[断开后的工作台](./images/remote-agent-offline.png)来自同一次 Windows 窗口测试。重连后能重新看到服务器上的回复，未发送的聊天草稿不会恢复。

目前远端支持同项目的 `@` 文件和 `#` 会话引用。暂不支持本机附件和图片、旁问、导出、运行中插队及远程自动化。已登记的旧自动化如果指向远程项目，会明确报错并停止本次执行。本机旧远程会话没有自动上传，旧记录的迁移单独处理。远程文档不调用本机划词解释。

连接记录在本机 `~/.dela/diagnostics/remote.jsonl`，只包含时间、阶段、耗时及错误类别。工具统计保留在远端项目数据目录的 `diagnostics` 中。本机的远程会话索引不提供离线阅读。

## 验证安装包

在仓库根目录使用 `.node-version` 指定的 Node 版本和项目声明的 pnpm 版本。

```sh
pnpm --filter @dela/harness... typecheck
pnpm smoke:harness
```

第二条命令会创建临时目录，只装刚打出的包和生产依赖，打开真实 SQLite，使用本机模拟模型跑两轮任务。预期看到“已重开会话、恢复子调用、撤销工具、取消并继续”和导出 13 条记录。调试时可用 `pnpm dev:harness --debug`。

Linux CI 使用临时 SSH 服务从空目录部署运行包，并让独立编辑器与远程任务修改同一份笔记。连接和服务器分别用临时密钥。测试会等两个客户端都退出才让模拟模型继续回答，随后从第三条连接检查文件修改、草稿冲突、历史、重复请求、过期停止指令、等待授权和本机索引。还会终止临时服务并验证中断恢复。见 [CI 配置](../.github/workflows/test.yml)和[远程测试](../packages/harness/src/test/daemon.remote.test.ts)。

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
- 客户端只写入项目编号、会话编号、最后观测到的状态和时间。标题、正文、工具输出只在连接期间供调用方使用。断开时工作台清除会话正文、标题和聊天草稿。首版没有离线阅读。
- 调用 `ask(sessionId, input, requestId)` 时给每次发送分配一个新 UUID。确认丢失时用 `status(requestId)` 查询，再用 `open(sessionId)` 读取进度。相同编号和内容不会重新执行。停止时必须传入当前执行编号 `cancel(sessionId, chat.runId)`，上轮的编号会被拒绝。
- 当前仅支持可信的单用户环境。项目目录是默认工作目录，工具仍拥有运行账号可用的文件和网络权限。请用独立低权限账号和测试资料。连接本机套接字等于获得该进程的工具调用能力。拒绝使用其他用户所有或组内、其他用户可访问的数据目录。

旧版远程文件回归仍按贡献指南运行。使用专用测试环境时可同时设置 `DELA_REMOTE_HOST`、`DELA_REMOTE_KEY`、`DELA_REMOTE_PORT` 和 `DELA_REMOTE_KNOWN_HOSTS`。最后一项指向已核实的主机公钥文件，测试将使用独立配置并严格核验指纹。

在专用测试账号中先为主目录下的 `dela-gui-smoke` 项目配置能返回 `DELA_R3_REPLY` 的模拟模型，再设置 `DELA_REMOTE_AGENT_SMOKE=1` 运行 `pnpm smoke:remote`。脚本会在真实工作台创建会话，检查发送、断线后隐藏正文和草稿、重连恢复回复。它只清理本次创建的项目文件目录，已有同名目录时会停止。远程服务及其测试会话保留在该账号的 `~/.dela-agent` 中。
