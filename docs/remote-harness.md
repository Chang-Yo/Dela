# 独立运行 Dela Harness

V4.5 的本地项目和远程项目都在普通工作台里聊天。桌面和 Linux 服务共用 [agentProtocol](../packages/harness/src/agent/protocol.ts)、Pi 工具和[数据库结构](../packages/harness/src/data/schema.ts)。远端独立进程使用随 Node 24 安装的 SQLite。这样在系统 C++ 运行库较旧的机器上也可以启动。桌面继续使用原有数据库驱动。

## 关闭 Agent 使用工作台

要在没有模型或校园账号的情况下编辑自己的文件，先运行 `pnpm build`，再运行 `pnpm start:editor`。目录包可直接执行 `Dela.exe --no-agent`。也可以设置 `DELA_AGENT=off` 后启动。这个开关在[桌面入口](../apps/desktop/src/main/bootstrap.ts)生效，重启后切换。退出已有桌面进程再试。已提交的远程任务继续在服务器运行。

1. 点击「新建笔记」选择新文件名，或用 Ctrl/Cmd + O 打开本地文件。只给页面提供用户在系统对话框中选过的文件。新建时拒绝覆盖已有文件。
2. 打开文本或 Markdown 文件，切换到代码模式修改并等待自动保存。文件在外部发生变更时会保留草稿。关闭后重新打开文件验证内容。
3. 点击「向右分屏」后打开另一份资料。PDF、Office 和图片可预览。这个窗口不提供聊天、SSH、自动化、校园模块或完整项目树。普通启动仍保留原来的桌面功能。

![关闭 Agent 后分栏编辑和阅读](./images/editor-workbench.png)

开发工作台时运行 `pnpm dev:workbench`。它在浏览器中提供两份样例，保存到该地址的浏览器本地存储。可直接调试打开、拖动、固定、关闭标签和调整分栏。`pnpm smoke:workbench` 在仓库外安装打好的包，检查类型、样式和两个工作台互不影响。`pnpm smoke:no-agent` 在构建后启动真实桌面，检查文件、分栏、PDF 和 Agent 调用入口。

[工作台包](../packages/workbench/src/index.ts)提供布局和标签组件，应用引入 `@dela-agent/workbench/style.css`，通过 `createWorkbenchLayout` 创建自己的布局，再向 `Workbench` 传入标题、内容和空白页。完整桌面的[标签装配](../apps/desktop/src/renderer/workbench/DesktopTabs.tsx)和[本地编辑窗口](../apps/desktop/src/renderer/editor.tsx)复用它。工作台沿用现有的四种标签编号，当前没有对外注册第三方标签的接口。

## 先试用独立编辑器

运行 `pnpm dev:editor`，打开终端中的本机地址。编辑 `notes.md`，保存后停掉进程并重启。内容保存在 `packages/editor/.tools/notes.md`。该入口只读写这份样例，无需启动桌面或配置模型。`pnpm smoke:editor` 会将编辑器打包，在仓库外安装并验证类型、样式和草稿读取。

桌面和样例都使用 [TextDocument](../packages/editor/src/TextDocument.tsx)。使用 `@dela-agent/editor` 时单独引入 `@dela-agent/editor/style.css`，通过 `EditorProvider` 传入 [createDocumentDrafts](../packages/editor/src/drafts.ts) 返回的草稿状态。宿主读取时提供版本，保存时比较版本。文件被改过会保留草稿，可查看文件版本或复制草稿。明确重新载入才会丢弃草稿。PDF 和 Office 预览由桌面提供，标签与分栏由 `@dela-agent/workbench` 提供。

[文档联动扩展](../extensions/document-agent/view/index.ts)负责解释 PDF 选区，并让聊天回复可以写入随记。构建后运行 `pnpm -C apps/desktop exec electron . --no-document-agent`，可验证没有这两项操作时的阅读、复制、高亮与普通聊天。共用的 Markdown 渲染在 `@dela-agent/markdown`，编辑器和聊天各自使用。`pnpm lint` 会检查两个方向的直接依赖。

## 从桌面连接 Linux 项目

1. 使用已经核实 SSH 主机指纹的独立低权限账号。需要 Linux x64 或 arm64、glibc、`/bin/bash`、[findmnt](https://man7.org/linux/man-pages/man8/findmnt.8.html)、可读取的 `/etc/machine-id` 以及至少 768 MiB 的可用空间。项目目录不能包含主目录或与安装目录重叠。请先用测试资料。
2. 开发环境先执行 `pnpm build:remote-harness`。打开远程项目，从标签组菜单选择「新增会话」，或从文件树上方的「远程 Agent」进入。核对项目目录并确认连接。单纯浏览文件不会安装 Agent。
3. 首次连接时桌面下载并校验目标架构的 Node，通过 SSH 上传到 `~/.dela-agent`。服务器自检 SQLite、Pi 和 QuickJS 后启动进程。服务器无需安装 npm。若尚未配置模型，按连接面板显示的路径在服务器配置，限制文件权限为 0600，然后断开并重连。
4. 在普通对话页发送任务。可以引用项目文件、切换服务器模型、查看本轮文件改动和停止执行。远端调用 Bash 工具时会显示原命令，选择「允许这一次」或「拒绝」。断开不会自动批准命令。编辑、写文件及其他工具仍按原有规则运行。授权按钮无法限制账号的文件和网络权限。
5. 从聊天标题栏断开后，剩余任务在服务器继续，未发送的聊天草稿会清除。离线列表显示会话编号和最后一次状态。点击「重新连接」恢复服务器上的记录和待确认命令。服务器进程如果意外退出，重连会尝试重新启动。上次未完成的任务显示为中断，请核对可能已写入的文件。若启动超时，先尝试重新连接。
6. 以后连接同一项目会核对节点、账号、项目编号、路径、协议和运行包版本。服务器切换后，即使项目路径相同也会停止连接。首次从旧版升级时，先确认连到原节点。只在连接成功后写入本机绑定。

[连接时的对话](./images/remote-agent-online.png)和[断开后的工作台](./images/remote-agent-offline.png)来自同一次 Windows 窗口测试。重连后能重新看到服务器上的回复，未发送的聊天草稿不会恢复。

目前远端支持同项目的 `@` 文件和 `#` 会话引用。暂不支持本机附件和图片、旁问、导出、运行中插队及远程自动化。已登记的旧自动化如果指向远程项目，会明确报错并停止本次执行。本机旧远程会话没有自动上传，旧记录的迁移单独处理。远程文档不调用本机划词解释。

连接记录在本机 `~/.dela/diagnostics/remote.jsonl`，只包含时间、阶段、耗时及错误类别。工具统计保留在远端项目数据目录的 `diagnostics` 中。本机的远程会话索引不提供离线阅读。

## 共享主目录和升级恢复

[SQLite 的 WAL 说明](https://sqlite.org/wal.html)解释了为什么数据库不能依靠跨机器共享的文件系统来协调读写。这里限制的是会话和程序的安装位置。远程项目文件仍可位于共享盘。

- 选择始终连接同一台服务器的 SSH 地址。安装程序读取节点和账号的组合摘要，原始机器编号留在服务器。相同机器编号的系统克隆无法仅靠这个摘要区分。请继续严格核对 SSH 主机指纹。
- 默认位置是 `~/.dela-agent`。若主目录是共享盘，先在该节点的持久本地磁盘上创建自己独占的目录，权限设为 `0700`。在 `~/.dela-agent-root` 里只写这个目录的绝对路径，例如 `/data/local/student/dela`。选择短路径并与项目分开。安装器通过 `findmnt` 核对 Linux 挂载类型，避免 9p 共享目录被底层的 ext4 磁盘误导。这项检查仍可能漏掉某些共享存储或临时容器卷，需自行确认实际存储位置。已有项目改目录前应停机并迁移全部数据。
- 桌面和服务器共用[会话执行逻辑](../packages/harness/src/agent/session/run.ts)。内核每轮结束时先请求系统把已追加的消息和工具结果写入磁盘，再报告完成。突然断电后可重开已完成的轮次。运行中尚未保存的内容可能丢失，系统不会重放这轮命令。用户文件改动与聊天记录分开保存。
- **升级前核对任务已结束。** 运行中的旧进程不会被自动替换。核对项目数据目录中的 `agent.pid`、进程可执行文件和 `--data` 参数都指向这个项目，再向该进程发送 `SIGTERM`。仅凭进程号可能误停无关程序。重连后由桌面安装、校验并启动所需版本。
- 服务停稳后，切换版本会先复制整个项目数据目录到安装目录下的 `backups/<项目散列>.<随机值>/previous`。请预留对应空间。**副本包含会话、工具原文及可能带有密钥的模型配置**，需与原数据一样保护。副本保留在服务器，需自行安排保留时间。它不包含用户项目文件，请另行备份。
- 新进程在就绪前退出，安装程序确认没有服务套接字后会把失败现场放到同一备份目录的 `failed`，再恢复 `previous`。看到「已恢复升级前数据」后用原版本重连。等待超时时先确认进程状态，仍可能在启动。SSH 中途断开、主机断电或新版已就绪后出错，都需要先检查进程和备份，不会强制覆盖现有数据。
- 已就绪的版本可以切回能读当前数据库的旧程序。跨数据库结构降级可能丢失升级后的会话。旧版缺少 `remote_requests` 回执表时升级会新增该表。请保留原副本和新版数据，确认兼容性后再操作。

## 验证安装包

在仓库根目录使用 `.node-version` 指定的 Node 版本和项目声明的 pnpm 版本。

```sh
pnpm --filter @dela-agent/harness... typecheck
pnpm smoke:harness
```

第二条命令会创建临时目录，只装刚打出的包和生产依赖，打开真实 SQLite，使用本机模拟模型跑两轮任务。预期看到“已重开会话、恢复子调用、撤销工具、取消并继续”和导出 13 条记录。调试时可用 `pnpm dev:harness --debug`。

Linux CI 使用临时 SSH 服务从空目录部署运行包，并让独立编辑器与远程任务修改同一份笔记。连接和服务器分别用临时密钥。测试会等两个客户端都退出才让模拟模型继续回答，随后从第三条连接检查文件修改、草稿冲突、历史、重复请求、过期停止指令、等待授权和本机索引。还会终止临时服务并验证中断恢复、节点不匹配、临时盘拒绝、升级失败后原库和配置逐字节恢复。见 [CI 配置](../.github/workflows/test.yml)和[远程测试](../packages/harness/src/test/daemon.remote.test.ts)。

### 如何复测断电恢复

只用没有业务数据的一次性 Linux 虚拟机和模拟模型。终止单个进程时，操作系统仍有机会把内存中的数据写进磁盘。验证断电恢复需要单独进行。

1. 把虚拟机的主目录挂到共享盘。V4.5 验证使用 9p，共享盘背后的磁盘为 ext4。首次连接预期会提示改用节点本地磁盘，并且不会创建 `~/.dela-agent`。
2. 将 `~/.dela-agent-root` 指向虚拟机的持久磁盘，确认模型能读取含测试内容的 `notes.txt`。记下已完成一轮的会话编号、请求编号、回复和工具输出，然后发起一轮会一直等待模拟模型的任务。
3. 保留磁盘并直接关闭这台测试虚拟机。重新启动后检查 `/proc/sys/kernel/random/boot_id` 已改变。用同一地址和账号重新连接，比较首轮消息、工具输入与输出。已完成请求应为 `completed`，未完成的应为 `interrupted`。
4. 用相同编号和内容重试首轮任务，确认消息数没有增加。新建另一会话验证可继续提问。检查本机索引没有测试正文和工具输出。

## 手动调试单项目进程

在仓库根目录执行以下命令生成安装包。

```sh
pnpm build:harness
pnpm --filter @dela-agent/harness pack --pack-destination .tools
```

把生成的压缩包复制到可信 Linux 服务器上的空目录。在该目录中用同版本 Node 安装，保留 `node_modules`。先用模拟模型检查服务器上的 SQLite、Pi 和 QuickJS。

```sh
npm install ./dela-harness-4.2.0-dev.0.tgz
./node_modules/.bin/dela-harness-demo --demo
```

手工调试不会调用桌面安装器的存储检查和升级备份。为每个项目指定独立的节点本地目录。示例假定项目已位于 `$HOME/notes`，项目和数据目录不能互相包含。首次启动时将路径和生成的项目编号写入数据目录，以后使用其他路径会拒绝启动。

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
import { connectRemoteHarness } from '@dela-agent/platform/remote/harness';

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
- 桌面额外保存节点与账号的组合摘要和项目绑定。会话索引只写入项目编号、会话编号、最后观测到的状态和时间。标题、正文、工具输出只在连接期间供调用方使用。断开时工作台清除会话正文、标题和聊天草稿。首版没有离线阅读。
- 调用 `ask(sessionId, input, requestId)` 时给每次发送分配一个新 UUID。确认丢失时用 `status(requestId)` 查询，再用 `open(sessionId)` 读取进度。相同编号和内容不会重新执行。停止时必须传入当前执行编号 `cancel(sessionId, chat.runId)`，上轮的编号会被拒绝。
- 当前仅支持可信的单用户环境。项目目录是默认工作目录，工具仍拥有运行账号可用的文件和网络权限。请用独立低权限账号和测试资料。连接本机套接字等于获得该进程的工具调用能力。拒绝使用其他用户所有或组内、其他用户可访问的数据目录。

旧版远程文件回归仍按贡献指南运行。使用专用测试环境时可同时设置 `DELA_REMOTE_HOST`、`DELA_REMOTE_KEY`、`DELA_REMOTE_PORT` 和 `DELA_REMOTE_KNOWN_HOSTS`。最后一项指向已核实的主机公钥文件，测试将使用独立配置并严格核验指纹。

在专用测试账号中先为主目录下的 `dela-gui-smoke` 项目配置能返回 `DELA_R3_REPLY` 的模拟模型，再设置 `DELA_REMOTE_AGENT_SMOKE=1` 运行 `pnpm smoke:remote`。脚本会在真实工作台创建会话，检查发送、断线后隐藏正文和草稿、重连恢复回复。它只清理本次创建的项目文件目录，已有同名目录时会停止。远程服务及其测试会话保留在该账号的 `~/.dela-agent` 中。
