# 贡献指南

欢迎参与 Dela 的开发与维护。Editor、Workbench、Harness 和 Library 可以分别开发。Electron 负责装配桌面和内置扩展。校园服务在 [Dela Apps](https://github.com/Chang-Yo/Dela-Apps) 中独立发布，只依赖公开接口。远程项目在用户指定的服务器上运行同一套 Harness。

贡献形式包括代码、文档、测试、设计、问题反馈，以及向需要的用户介绍 Dela。开始之前，请先阅读本指南的[架构](#架构)与 [AGENTS.md](AGENTS.md)。如果改动只用于自己的版本、不打算合回上游，见[定制指南](CUSTOMIZING.md)。

## 如何参与

### 报告问题

- 提交前先搜索 [Issues](https://github.com/Chang-Yo/Dela/issues)，确认是否已有相同问题。
- 说明应用版本、操作系统、复现步骤、预期结果与实际结果；附上截图、日志或最小复现工程。提交前请隐去账号、token、邮箱正文等个人凭据信息。
- 一个 issue 只描述一个问题，避免将多个不相关的问题合并提交。
- 修复既有 bug 的 PR 必须链接能够证明故障已发生的证据：issue、日志、截图或复现步骤。

### 功能建议与讨论

- 使用问题、体验反馈与想法交流适合在 [Discussions](https://github.com/Chang-Yo/Dela/discussions) 中提出。
- 新功能、行为变化与架构调整应先通过 issue 或讨论说明要解决的问题、受益对象与优先级。维护者确认方向后再开始实现。
- 明确不会添加的功能将集中记录在 `docs/what-we-not-do.md`（文档仍在整理）。开始实现前如不确定方向是否在范围内，请先提交 issue 确认。

### 提交代码

代码改动通过以 `dev` 为目标的 Pull Request 提交，具体要求见 [PR 要求](#pr-要求)。即使改动较小，也建议先在 issue 或讨论中说明；维护者可提前指出是否存在更简单的方案。

### 分支与合并流程

- `dev` 是默认开发分支。从最新的 `dev` 创建功能分支，贡献 PR 统一提交到 `dev`；使用 GitHub CLI 时指定 `--base dev`。
- `main` 用于发布集成，只有仓库管理员可以发起 `dev` → `main` 的 PR。普通贡献者不得向 `main` 提交 PR。
- 合并前完成评审与相关检查，合并后删除功能分支。fork 贡献者从上游 `dev` 同步代码，PR 目标选择 `Chang-Yo/Dela:dev`。

### 推广与文档

- 在班级群、社团、技术社区介绍 Dela，或撰写使用体验、教程与问题记录，均有助于项目推广。
- 文档纠错与补充说明可直接提交 PR。面向用户的变化应同步更新 README，重要改动应同步更新 CHANGELOG。
- 发现安全漏洞时请勿公开讨论，应按 [SECURITY.md](SECURITY.md) 的方式私下联系作者。

## 开发环境

| 工具            | 版本                                      | 何时需要                     |
| --------------- | ----------------------------------------- | ---------------------------- |
| Node.js         | `.node-version`                           | 总是                         |
| pnpm            | `package.json` 的 `packageManager`        | 总是                         |
| Git for Windows | 不固定                                    | Windows 上 Agent 的 Bash     |
| Go              | `helper/go.mod` 声明 1.22，CI 固定 1.27.5 | 开发远程项目功能或本地打包时 |

CI 使用上述固定版本，本地推荐与 CI 一致。`package.json` 的 `engines` 声明兼容范围，`engineStrict` 拒绝范围之外的版本。

在 Windows 上，可将 Node 与 pnpm 安装到仓库内被 Git 忽略的 `.tools/` 目录，并在 PowerShell 中为当前会话启用：

```powershell
. ./scripts/use-local-tools.ps1
```

新克隆的仓库不包含 `.tools/`，需自行安装上述版本。Apple Silicon Mac 也可将校验后的官方 Node 压缩包解压到 `.tools/`，保留原目录名，然后在当前 shell 中启用：

```sh
export PATH="$PWD/.tools/node-v$(cat .node-version)-darwin-arm64/bin:$PATH"
```

安装依赖后在仓库根目录启动开发窗口。

```sh
pnpm install
pnpm dev
```

`pnpm install` 的 `postinstall` 会下载 Electron 运行时，并在 macOS 上修正 `node-pty` 的 `spawn-helper` 可执行位。

在 Windows 上，Git for Windows 是运行前提而非可选项：Agent 的 Bash 工具依赖它（内置终端跟随系统 shell，不依赖它）。macOS 使用系统 `/bin/bash` 与本机 Git/SSH，无需安装 MinGit。仅开发本地功能无需 Go；开发远程项目功能前运行 `pnpm build:helper --all`，需要远端搜索时再运行 `pnpm fetch:remote-rg`。helper 产物保存在被 Git 忽略的 `vendor/dela-helper/`，本地 `package:dir`、`package:dist` 会自动重建两种架构，CI 使用同次运行从源码构建的产物。

模型和搜索服务在桌面设置中配置。校园服务由用户安装并在各应用内登录。请勿提交 `.env`、签名私钥、个人数据、日志与本地工具。

构建基线为 Windows 10 x64 与 macOS 13.0 arm64；这只是构建基线，不代表最低系统已经过实机验收。

macOS 本地验证不找签名身份、不发布：先运行 `CSC_IDENTITY_AUTO_DISCOVERY=false pnpm package:dist --mac --arm64 -c.electronDist=node_modules/electron/dist`，再用 `apps/desktop/scripts/verify-macos-package.ts` 与 `--smoke-test` 检查 `.app`。这些检查不代表正式签名应用、全部账号业务或全部模型调用已验收。

### 独立调试 Harness

安装依赖后运行 `pnpm dev:harness`。它使用和桌面相同的 Agent 协议、Pi 执行循环、文件工具和会话存储，运行时只启动 Node。模型由本机随机端口的模拟服务响应，只监听 `127.0.0.1`，只有预设问题会触发工具。无需密钥。请使用虚构数据。

单独构建运行 `pnpm --filter @dela-agent/harness build`。`pnpm smoke:harness` 会打包并在仓库外的空目录只安装该包，执行两轮演示，再清理临时目录。桌面从工作区直接加载源码，服务端安装包内联使用到的 platform 代码。产物与 Linux 连接方法见[远程运行说明](docs/remote-harness.md)。

- `pnpm dev:harness --demo` 在两个独立进程里演示编辑、工具搜索、脚本批量调用、普通调用、停用、重开、取消与继续。每次使用新的 `.tools/harness/demo-*` 目录并自动导出统计。无交互终端且无参数时也运行演示。
- 交互模式下输入 `/edit`，观察第一次编辑被拒绝、读取笔记、再次编辑成功。输入 `/tools`、`/direct` 和 `/revoked` 观察模拟工具的两种调用方式及停用结果。`/exit` 退出。管道输入请指定 `--interactive`。
- `pnpm dev:harness --resume` 继续最近的交互会话。用 `/recall` 回顾上次修改，再用 `/editAgain` 复核重开后的读取要求。`/slow` 在收到首段回复后自动取消，`/resume` 验证下一轮仍可回答。
- `pnpm dev:harness --debug` 在本机随机调试端口等待连接。可在 `packages/harness/src/agent/session/run.ts` 和 `packages/harness/src/harness/session-harness.ts` 设置断点。

交互资料在 `.tools/harness/dev`，包括原始会话和笔记。用 `/stats` 看统计，`/export` 把按次记录 CSV 和含统计的 JSON 写入 `.tools/harness/exports`。退出后可用 `pnpm dev:harness --stats` 或 `pnpm dev:harness --export`。不要分享整个调试目录。

### 独立调试 Desktop

安装依赖后可以进入 `apps/desktop` 执行 `pnpm dev`、`pnpm build` 或 `pnpm package:dir`。在仓库根目录也可运行 `pnpm dev:desktop`、`pnpm build:desktop` 和 `pnpm package:dir`。`pnpm ui:doctor` 检查组件入口、React 版本和主题样式。

桌面开发产物在 `apps/desktop/out`。`apps/desktop/dist` 存放安装包和解包目录。桌面版本、Electron 入口和原生依赖由 [桌面清单](apps/desktop/package.json) 管理。仓库根目录的 `pnpm check` 覆盖所有项目。根目录的 `.build`、`vendor` 和 `assets` 分别提供远端构建产物、分发工具和品牌素材。开发服务器不会读取用于发布的 `.env`。

### 独立应用

`pnpm smoke:packages` 检查可发布的 npm 包和脚手架。`pnpm smoke:app-host` 验证宿主和扩展点。下载可信的[发行包](https://github.com/Chang-Yo/Dela-Apps/releases/latest)后，可用 `pnpm smoke:apps <课堂安装包路径>` 单独验证课堂视频，或用 `pnpm smoke:apps-suite <十个安装包所在目录>` 验证全装和全卸。两者使用隔离的桌面配置并执行包内代码。详见[应用开发说明](docs/apps.md)。

### 内置扩展

桌面默认启用随源码提供的五个扩展。构建后用 `pnpm start:no-extensions` 启动基础桌面。只关闭一项可用 `pnpm -C apps/desktop exec electron . --no-todo`，也可换成 `--no-library`、`--no-notifications`、`--no-automation` 或 `--no-document-agent`。这些选项在启动时生效，原有数据保留。

`pnpm smoke:no-extensions` 会用临时目录和本机模拟模型，从编辑器保存笔记，再让 Agent 读写同一份文件。CI 另在移走整个 `extensions/` 后重建，检查上一次的待办脚本也已从构建产物中移除。`--no-agent` 独立验证纯编辑器入口。

### 资料库

`pnpm dev:library` 可单独调试个人文件的选择、筛选和阅读。`pnpm build:library` 生成库和类型声明。在桌面构建后，运行 `pnpm smoke:library` 与 `pnpm smoke:no-library` 验证资料入口、通用会话以及 Editor 和 Agent 对同一份项目文件的读写。手动启动时使用 `--no-library` 或环境变量 `DELA_LIBRARY=off`。测试使用临时数据和本机模拟模型。

### 升级前盘点

将 Dela 导出的备份解压到独立目录。运行 `pnpm inspect:upgrade "备份副本目录"`，目录下应有 `应用数据/dela.db`。工具只读统计记录、目录和凭据类型，`null` 表示对应的表或配置缺失。它不会迁移数据、解密凭据或验证文件正文完整性。保留原备份，避免共享包含个人配置的副本。

旧项目里的线上资料可能只有一个引用。升级前先在旧版导出重要课件和帖子。`pnpm recover:campus "备份副本目录" "已建空输出目录"` 只恢复缓存匹配的 Canvas 课件与未发邮件草稿。按旧引用检查 `Canvas/清单.json`，缺失或失配时命令返回非零。草稿的内嵌图片和附件用编号命名，原名见 `草稿.txt`。待确认邮件中的附件引用需要手动核对。导出不登录、不发送、不写回数据库。

部分旧版备份排除了水源快照。若副本含 `应用数据/shuiyuan-snapshots` 和密钥，在原电脑、原系统账户下运行 `pnpm recover:shuiyuan "备份副本目录" "已建空输出目录"`。工具离线导出 Markdown 和附件，不修改原件。导出内容为明文，请放在私人目录。

### 工具诊断

桌面端默认关闭工具诊断。仅在调试时为桌面进程设置 `DELA_TOOL_LOG=1`，重启生效。用 `pnpm dev:harness --desktop --stats` 查看，或用 `--desktop --export` 导出。取消环境变量并重启可停止记录。桌面日志位于 `~/.dela/diagnostics`，最多两份，每份 2 MiB，关闭后原有日志保留。导出文件另存，按需自行清理。

统计按工具和主、子调用分别计算。P50 和 P95 表示一半和 95% 的调用在相应时间内结束，主调用已包含等待子调用的时间。权限未知表示没有观察到明确的授权判断。日志记录时间、耗时、结果、权限、固定错误码和本机代号，不记录工具参数、结果正文、文件路径或凭据。外部工具名和调用标识使用本机代号。导出仍会反映使用时间和频率，分享前请检查。

## 本地测试

提交前应至少运行与改动相关的检查。完整检查如下：

```sh
pnpm format:check
pnpm lint
pnpm build
pnpm test
```

以上四项组合为 `pnpm check`。`pnpm build` 会按根目录 `tsconfig.json` 的清单检查内核、主进程、preload、渲染端和脚本（含 Vite 与 Vitest 配置）。单独检查类型用 `pnpm typecheck`。

根据改动范围补充相应的冒烟或真机测试：

| 场景                     | 命令                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------ |
| Electron 基础冒烟        | `pnpm smoke`                                                                                     |
| 本机技能                 | `pnpm smoke:skills`                                                                              |
| 离线运行时与本地工具     | `pnpm smoke:runtime`                                                                             |
| 原生菜单、窗口关闭与恢复 | `pnpm smoke:desktop`                                                                             |
| 工作区、离线恢复         | `pnpm smoke:workspace` / `pnpm smoke:upgrade`                                                    |
| 远程项目真机回归         | `pnpm test:remote`（先 `pnpm fetch:remote-rg`），需要 `DELA_REMOTE_HOST`，可选 `DELA_REMOTE_KEY` |
| 远程项目窗口冒烟         | `pnpm smoke:remote`，同样需要 `DELA_REMOTE_HOST`                                                 |
| 打包目录启动             | `pnpm package:dir` 后运行 `apps/desktop/dist/win-unpacked/Dela.exe --smoke-test`                 |

- 修改 `packages/platform/src/remote/`、`tests/integration/remote/`、`apps/desktop/src/modules/remotes/`、`helper/` 或远端路径与上下文镜像时，必须通过 `pnpm test:remote` 在真机上执行回归；该套件在默认测试与 CI 中均会跳过。
- 涉及构建、原生依赖或打包时，另跑 `pnpm smoke` 并启动打包目录。
- 通用冒烟用当前版本的入口创建和读取数据。旧格式的样本和升级断言放在负责升级的模块测试里；跨版本的整库升级放在 `apps/desktop/src/main/migrations/test/`。需要操作系统密钥存储等真实环境时，由对应模块的冒烟脚本验证。
- 冒烟脚本使用独立测试目录与脱敏数据。除显式联网的 `agent-smoke` 外，不应向真实服务发送请求；启动应用的冒烟必须把 home 指向临时目录。
- CI 入口为 `.github/workflows/ci.yml`，在 PR 变更及推送到 `dev`、`main` 时运行，按变更范围调用 quality、test、helper、desktop-windows 和 desktop-macos workflow，并由 `CI required` 汇总结果。普通文档只检查格式；workflow 改动额外检查 GitHub Actions 配置。CI 分步执行命令，并检查冻结锁文件安装、打包布局与打包后启动；本地 `pnpm check` 通过不代表 CI 一定通过。
- 修改 `helper/` 后应执行 `pnpm build:helper --all`，验证 amd64 与 arm64 都能构建；只提交源码，二进制不入库。
- 升级 `extraResources` 时按各目录 README 的升级步骤做（`vendor/openssh/`、`vendor/bin/`），并在打包目录里实跑：`ssh.exe -V` 与一次真实连接，rg、fd 的 `--version`。MinGit 只改 `scripts/prepare-runtime.ts` 里成对的版本与 SHA256 常量；远端 rg 的版本与 SHA256 只在 `scripts/fetch-remote-rg.ts`，二进制不入库。helper 由发布与 CI 从当次源码重建。

## 架构

改代码前先读这一节。依赖规则由 `pnpm lint` 检查；设计原则靠评审守住，要推翻其中一条，先和维护者讨论，理由写进 commit。

```text
┌──────────────────────────────┐
│ Renderer (React)             │
│ 标签工作台、设置、预览、终端 │
└──────────────┬───────────────┘
               │ preload / IPC（契约白名单）
┌──────────────▼───────────────┐
│ Electron Main                │
│  ├─ Pi Coding Agent（内核）  │
│  ├─ 通用工具 / Skills      │
│  ├─ 模块 / 远程项目          │
│  ├─ SQLite + safeStorage     │
│  └─ Skills / 终端 / 更新     │
└──────────────┬───────────────┘
               │ SSH（一次性命令 + helper 隧道）
        ┌──────▼──────┐
        │ Linux 远端  │
        └─────────────┘
```

### 目录与分层

```text
Dela/
├─ extensions/                随桌面装配的可选内置扩展
│  ├─ library/               个人文件与应用资料入口
│  ├─ todo/                  待办清单、日历、搜索和技能
│  ├─ notifications/         铃铛、通知中心和新消息提醒
│  ├─ automation/            任务调度、运行历史与会话标记
│  └─ document-agent/        PDF 划词解释与回复摘录
├─ tools/upgrader/           离线备份盘点与恢复工具
├─ packages/
│  ├─ editor/src/             文本、文档和标注
│  ├─ workbench/src/          标签、分组与布局
│  ├─ sdk/src/                独立应用可使用的清单、接口与打包工具
│  ├─ create-app/             独立应用脚手架和模板
│  ├─ markdown/src/           文本编辑器与会话共用的 Markdown 显示
│  ├─ app-host/src/           验签、版本、授权、进程与停用
│  ├─ platform/src/           通信定义、宿主端口、配置与远程文件传输
│  │  ├─ protocol/            Agent 协议、模块契约与视图类型（只依赖 zod）
│  │  └─ remote/              SSH、helper、远程 Harness 连接
│  └─ harness/src/            同一份源码供桌面和 Node 使用
│     ├─ agent/               Pi 接入、会话、旁问、子 Agent 与后台任务
│     ├─ harness/             窗口冻结、工具按需检索、代码编排与后台压缩
│     ├─ capabilities/        工具、Skills、MCP 与联网
│     ├─ data/                会话表、打开数据库和执行迁移
│     └─ node/                独立 Node 入口、调试与 Linux 常驻进程
├─ apps/desktop/              Electron 应用，拥有产品版本、构建配置、桌面脚本和安装包配置
│  ├─ src/bootstrap/          modules.ts 组装主进程，views.tsx 组装界面
│  ├─ src/main/               Electron 入口、数据库、旧版数据过渡、IPC 注册与宿主端口实现
│  ├─ src/preload/            按契约开放给页面的接口
│  ├─ src/renderer/           窗口外壳、导航与工作台装配
│  ├─ src/modules/            应用、对话、文档、远程项目、设置、搜索界面、终端、工作区等
│  ├─ src/ui/                 仅在桌面复用的交互组件
│  ├─ scripts/                开发、技能构建与桌面冒烟脚本
│  └─ test/                   需要桌面端与具体扩展的集成测试
├─ host/                      内置扩展和桌面之间的接口、任务来源、消息分发与搜索
├─ shared/src/                多个界面使用的组合组件与交互工具，只在仓库内通过显式入口使用
├─ styles/theme.css           Dela 的排版、语法高亮与 Kynthos 主题映射
├─ tests/integration/         远程文件与协议等跨包验证
├─ helper/                    远程项目的 Go helper
├─ scripts/                   远程资源准备、工作区校验与发布包验证
├─ docs/                      条款与功能边界
├─ vendor/                    rg/fd、Windows 兜底 OpenSSH 与不入库的 helper 构建产物
├─ LICENSES/                  随源码分发的第三方许可证
├─ assets/                    图标与品牌素材
└─ build/                     打包用图标等构建资源
```

每个模块按需包含 `index.ts`（模块定义，主进程侧出口）、`contract.ts`（main 与 view 之间的契约）、`main/`、`view/`（`view/index.ts` 是界面侧出口）、`data/`（`data/schema.ts` 是本模块的表与迁移）；Agent 的 Skill 与脚本放在 `main/agent/skill/`。测试放在源码旁或同目录的 `test/` 下。

依赖规则：

1. `packages/harness` 和 `packages/platform` 不依赖 Electron、React，也不引用 `app`、`modules`、`ui`，宿主能力经 `@dela-agent/platform/ports` 注入；`@dela-agent/platform/protocol` 只依赖 zod
2. 基础控件从 `@kynthos/ui` 的组件入口导入。`apps/desktop/src/ui/agent` 组合会话界面，通用组件不能反向引用它。
3. 模块之间只通过对方的 `index.ts`、`runtime.ts`、`contract.ts` 或 `view/index.ts` 引用；`view/` 只能引用 `@dela-agent/platform/protocol`、`host/module.ts`、其他模块的 `contract.ts` 与 `ui`，不能引用本模块的 `main/`；主进程侧不能引用 `view/`
4. 桌面和内置扩展不引用外部应用的代码。前端、技能、工具、搜索、通知等由应用在清单声明，宿主按授权登记。`pnpm lint` 检查源码边界，独立应用在自己的仓库构建。
5. 桌面在启动时把项目、模型和消息等能力传给内置扩展。`pnpm lint` 检查包和扩展对 Desktop 的反向引用以及不同扩展之间的直接引用。
6. `host/module.ts` 不引用任何模块，它与模块共用的类型放在 `@dela-agent/platform/protocol`
7. 模块自行把资料导出成项目目录中的普通文件。文件树和编辑器通过磁盘读取。
8. 内置扩展由 `apps/desktop/src/bootstrap/modules.ts` 和 `apps/desktop/src/bootstrap/views.tsx` 按需装配。宿主与其他扩展不能直接导入可选扩展。任务来源和消息分发分别由 `host/tasks`、`host/messages` 提供。关闭通知中心后，订阅消息的自动化仍可工作。
9. 通用会话不自动注入业务目录、资源清单和应用能力。用户主动引用文件，或 Agent 通过 `tool_search` 找到匹配项后再读取。个人指令、个人技能与手动配置的 MCP 保留原设置。

### 改动落在哪里

| 你要做的事                         | 改动位置                                                                   |
| ---------------------------------- | -------------------------------------------------------------------------- |
| 只改某个内置功能的界面             | `extensions/x/view` 或 `apps/desktop/src/modules/x/view`                   |
| 交大接口改版，或需要从学校取新数据 | [Dela Apps](https://github.com/Chang-Yo/Dela-Apps) 中对应应用的后端        |
| 新增一个校园功能                   | `npx @dela-agent/create-app@latest my-app` 创建独立应用                    |
| 让 Agent 获得某个领域的新能力      | 对应模块 `main/agent/skill/` 里的指令与 scripts                            |
| 一个模块需要另一个模块的数据       | 内置模块经对方的 `index.ts` 调用。应用之间使用同一发布者提供的授权连接     |
| 让 Agent 获得通用的新工具          | `packages/harness/src/capabilities`                                        |
| 移动端也需要的新能力               | `@dela-agent/platform/protocol`，**先和维护者确认版本策略**                |
| 新的跨模块概念                     | `core` 或 `host/module.ts`，**先和维护者讨论**，结论补进下面的「设计原则」 |

仅服务于某所学校的功能放到外部应用。让宿主提供与学校无关的能力，例如打开用户选中的文件。

### 设计原则

- **优化目标**　以单用户为主，桌面仍由根项目打包。独立 Node 宿主可在另一台机器运行。用 pnpm 工作区管理两者共享的代码，跨包只通过包名和公开入口引用。
- **本地优先**。桌面将新保存的模型、搜索与 MCP 凭据写入系统钥匙串保护的加密文件。`~/.dela` 的 JSON 保留地址、设置、引用和第三方字段。旧配置和手写条目仍可能含明文。只迁移用户保存的条目，先读回验证，再切换引用。复制配置到另一台机器需重新填写密钥。
- **Pi 是 core 的私有引擎**：Pi 负责执行循环、会话树与重试，Dela 通过 Pi 扩展按需加载技能和工具，管理上下文窗口与压缩。Pi 的类型不出 `core`，界面只看 Dela 自己的视图类型。模型厂商以 Pi 的目录为准，Dela 不维护自己的预设。应用可通过 SDK 提供 Skill、MCP 工具和页面。项目级技能从 `.agents/skills` 发现。
- **提示卡**：Dela 的全局工作规则、摘要要求与压缩后的交接说明保存在 `packages/harness/src/agent/prompts/` 的 Markdown 文件中，随构建内联。system card 替换 Pi 默认身份前言，保留 Pi 的工具与环境信息。显式自定义 system prompt 时，system card 作为追加规则。面向模型的工具说明与操作指引用精炼英文，保留必要的参数和副作用约束。摘要要求与交接前缀改编自 Codex，来源与许可见 `LICENSES/codex.txt`。交接前缀和目录变更提醒仅进入模型请求，不写回历史。
- **领域能力外置**。应用可以只提供 Skill、MCP 或页面。通用会话按需检索应用工具和说明。远程项目不挂载桌面的应用和凭据。
- **两种契约**：模块的 `contract.ts` 只连接同一模块的 main 与 view，可以随时改。Agent 协议（`@dela-agent/platform/protocol/agent.ts`）由桌面与移动端共用，只能新增，不兼容的改动要升 `AGENT_PROTOCOL_VERSION`。新功能先判断它属于 Agent 交互（进协议）还是桌面便利功能（不进协议）。协议 v1 以单用户为前提：不做多端冲突处理，不加事件序号，本地路径照传。
- **进程边界**。renderer 不导入 main，不直接访问文件系统、数据库或凭据。桌面经 preload 的 `bridge` 通信。应用页面在隔离的 iframe 中运行，经 SDK 请求宿主操作。登录窗口使用独立会话，不加载桌面 preload。
- **数据归属**：会话与项目文件归桌面端 core，移动端经协议访问；待办、笔记、草稿只在桌面；学校数据由桌面端与移动端各自直连学校。跨部署单元时，重复比耦合好。
- **数据库**：只有一个 `dela.db`，桌面负责建表和迁移，脚本只打开已存在的库；写入用短事务和 SQLite 的忙等待，不引入额外调度。谁的表谁在 `data/schema.ts` 声明，只有表的主人写自己表的 SQL；迁移按 `YYYYMMDD-简述` 命名登记，fork 与上游不会撞号；跨模块外键只能顺着代码的依赖方向。
- **模块协作的优先顺序**：桌面接入通过 `index.ts`，脚本与桌面共用的普通 Node 能力通过 `runtime.ts` 导出，后者不加载窗口与模块注册代码；一个使用方、多个提供方时，由使用方开注册口；有多个监听方时才用事件。注册表是主进程唯一允许的模块级可变状态，只在启动时写入，不做自动扫描。
- **文档与工作台分工**：`document` 负责文件预览、编辑、自动保存与关闭清理，CodeMirror 编辑文本，Streamdown 渲染 Markdown。`workbench` 负责标签、分栏与布局；`workspace` 负责项目、文件树与文件读写。文档的模式、滚动位置和撤销记录只在内存中保留，不另存数据库。
- **导出到项目**：由来源模块在用户选定的目录生成普通文件及配套资源。项目树读取磁盘，模块提供的资料不在树里注册特殊类型。已有文件采用另存名称，保留用户编辑的内容。
- **界面状态按归属放**：后端数据只在 TanStack Query 的缓存里存一份；主进程推送的完整状态写入同名查询的缓存，增量事件流进领域 store，都只在启动时订阅一次；页面跳转只有 `navigate(target)`；外壳的接入点是视图定义里的声明式字段。
- **待办是用户安排的唯一入口**：课表只显示学校课程，只读。需要同时看课程与个人安排时，由 Agent 分别读取，界面不合并。
- **远程项目**。在远端运行的会话使用服务器自己的模型、凭据、工具与会话目录，桌面经 SSH 取回状态和消息，本机持久化索引。桌面安装的应用只提供给本机会话。详见[远程运行说明](docs/remote-harness.md)。
- **权限边界**：Agent 的 Bash 与文件工具以当前用户权限运行，没有额外沙箱。这是已知设计取舍，不应视为待修复漏洞，也不应描述为安全隔离。
- **文件管理**：workspace 对界面提供统一的创建、查询、移动、删除与导入入口，共用路径和冲突规则；本地执行文件系统操作，远端调用 helper。项目登记与会话生命周期保留在项目管理中。回收站能力按执行端区别提示，跨本地与远端传输使用上传、下载，不隐式删除源文件。
- **平台**：正式发布 Windows x64 与 Apple Silicon macOS，Linux 桌面端不支持。业务逻辑与数据格式共用，平台差异收在进程启动、路径与系统交互函数里。

## 代码规范

- 命名、缩进、注释密度与错误处理方式应与周围代码保持一致。请勿顺带修改相邻代码、重构没有问题的文件或统一格式。
- 只修改必要内容。每一行改动都应对应正在解决的问题；因改动而不再使用的 import、变量与函数应一并清理。
- 注释应说明设计定位、模块在整体架构中的作用以及 Magic Number 的取舍，不应重复解释代码本身。
- 类型检查、lint 与格式检查必须通过：`pnpm typecheck`、`pnpm lint`、`pnpm format:check`。
- 保持精确依赖与锁文件（`saveExact` 与 `engineStrict` 已开启），不要在 `package.json` 中写入范围版本。新增依赖应连同锁文件一起提交，并说明必要性。`dependencies` 只放主进程运行时要加载的包（electron-builder 会连闭包原样收进 asar），渲染层依赖放 `devDependencies`；放错边等于把 npm 目录再装一遍，安装包会变大。
- 优先复用现有函数或文件；仅在出现真实重复与多个调用方后提取抽象。
- 不为一次性代码做抽象，不保留死代码。改动导致某段自研 UI 或样式不再使用时，应一并清理。
- 控件从 `@kynthos/ui/Button` 等子路径导入。桌面专用交互放在 `apps/desktop/src/ui`，跨包复用的界面放在 `shared/src`，通过私有工作区 `@dela-internal/components` 声明的入口引用。发布 Editor 与 Workbench 时会把所需的共用实现打包进去。独立应用直接依赖 Kynthos。
- 尺寸应由 rem 派生，禁止写死像素字号与宽高；仅边框、描边、阴影、媒体与容器查询断点、第三方无法修改的固定值以及拖拽调宽容器保留 px。换算基准与字号约定见 [apps/desktop/src/ui/README.md](apps/desktop/src/ui/README.md)。
- 应区分已验证事实、待验证能力与产品设想。不得以占位结果宣称功能完成，也不得将模拟验证描述为实机验收。
- 重要改动应同步更新 [CHANGELOG.md](CHANGELOG.md)，条目保持简短：更新内容弹窗会原样展示每个版本的条目；面向用户的变化应更新 [README.md](README.md)；架构与流程变化应更新本文件。

### 提交信息

仓库使用 Conventional Commits，scope 取受影响的模块或业务域：

```text
feat(update): migrate to NSIS updates with electron-updater
fix(chat): 随聊 @ 候选不再列出其他项目的文件
docs(release): 记录 NSIS 更新发布与验收流程
build(release): 发布 NSIS 安装包和更新元数据
chore(release): 1.0.0
```

常用 type 为 `feat`、`fix`、`docs`、`build`、`chore`。描述可使用中文或英文，但应与同一区域的既有风格保持一致；不要使用「第一轮」「批次」等不携带信息的词。

一个提交应只完成一件事，并能用一句话说明。请勿在同一提交中顺带修改相邻代码、重构没有问题的文件或统一格式，以免影响评审。

## PR 要求

**提交 PR 之前，先在 Issues 或 Discussions 中说明意图。** 新功能、行为变化与架构调整必须先确认方向；小修复提前说明，可避免重复工作或触及已知取舍。

### 提交清单

- 遵守[分支与合并流程](#分支与合并流程)。一个 PR 只解决一个问题，不应混入无关的重构、格式化或顺带修复。
- PR 标签由 `.github/workflows/pr-labels.yml` 按大小、类型与受影响的架构层和模块（`core`、`extensions`、`mod:chat`、`ext:todo` 等）维护。手动改动在下次 PR 事件时会被校正。
- 执行与改动相关的检查，并在 PR 描述中列出实际执行的命令与结果；未执行的检查不得标记为通过。
- 修复 bug 时应链接 issue 或复现证据；界面改动应附截图或录屏，并说明 Windows 与 Apple Silicon macOS 各自的验证范围。
- 按 [PR 模板](.github/PULL_REQUEST_TEMPLATE.md) 填写描述。用 `gh pr create` 创建时模板不会自动填充，需加 `--template .github/PULL_REQUEST_TEMPLATE.md`，或把模板内容粘贴到正文。
- PR 描述应说明改动内容、原因、用户影响与已知限制，并关联相关 issue。
- 新增依赖、修改 `helper/`、打包配置或 CI 时，应在 PR 中单独说明影响范围，并确认相关产物与锁文件已一并提交。
- CI 必须通过。维护者可关闭方向不符、范围过大或无法验证的 PR；对于明确不实现的功能，会说明原因或指向 `docs/what-we-not-do.md`。
- 提交即表示你同意自己的贡献以 GPL-3.0-or-later 授权分发，并确认你拥有相应授权权利。引入第三方代码必须保留其许可证与来源，并注明所做修改；来源不明或许可证不兼容的代码不得进入仓库。如不确定，应在 PR 中写明来源与许可证并等待维护者确认。

## 对 AI 辅助贡献的要求

允许并鼓励使用 AI 工具，但提交者仍需对结果负责。

1. **理解每一行。** 提交者应能解释改动的原因、边界与失败路径，并在评审中自行回答相关问题，不得由 AI 代为回答。
2. **实际验证。** 在可运行的真实平台上执行检查；不得声称未运行的测试已通过，也不得将推测描述为已验证。平台相关问题应如实标注验证范围。
3. **先讨论，再提交 PR。** 未经方向确认的大规模 AI 生成改动，维护者可直接关闭。PR 应保持小而聚焦，便于逐行评审。
4. **不得编造。** 不得虚构 API、测试结果、用户需求、issue 回复或性能数据；不确定时应明确说明并查证。
5. **由人类回答关键问题。** 评审中要求说明的问题必须由人类贡献者回答，AI agent 不得代为作答；缺少答案时应提问并等待。
6. **遵守仓库规则。** AI agent 必须阅读并遵守 [AGENTS.md](AGENTS.md)，但不得编辑该文件；如被要求修改，应提醒对方自行编辑。
7. **不修改无关内容。** 不得擅自修改、删除或提交工作区中他人的改动、未参与的文件或既有废弃代码。

维护者将按与人类贡献者相同的标准评审 AI 辅助提交；质量不足、难以维护或无法验证的改动会被拒绝。

## 发布

面向维护者。`release.yml` 已检查 tag 与 `apps/desktop/package.json` 版本一致、`latest.yml` 与 `app-update.yml` 齐全、已公开的版本不覆盖重发；这里只记它检查不到的事。

- Rulesets 无法限制 PR 发起人或来源分支，合并前需确认指向 `main` 的 PR 由管理员发起且来自 `dev`。
- 升版用 `pnpm version:patch`、`version:minor`、`version:major` 或 `version:bump`，它们只改 `apps/desktop/package.json` 的版本，不建 commit 与 tag。
- 发版前把 `CHANGELOG.md` 的 `## Unreleased` 改成 `## <版本> - <发布日>`。更新内容弹窗只认 `## X.Y.Z - 日期`，留在 `Unreleased` 下的条目会被静默跳过。
- 推 `v*` tag 触发 `release.yml`。`CI required` 会按路径跳过任务，不能替代全部发布检查。
- 更新源是自有 CDN 的 Generic provider，由独立侧同步，CI 不持有 CDN 凭据；同步时安装包与 blockmap 必须先于元数据就绪。
- 云端冒烟不能替代签名、公证与自动更新验收。

## 安全策略

请勿在公开 issue、讨论或 PR 中披露安全漏洞。重大安全问题应直接私下联系作者，具体渠道、支持范围与处理方式见 [SECURITY.md](SECURITY.md)。

- 漏洞报告应包含受影响的版本与平台、复现步骤、影响范围，以及可选的修复建议。
- 请勿在报告中附带真实账号、token、邮箱正文或他人数据；必要时先脱敏。
- 修复发布前，请为维护者保留合理时间，不要公开细节。
- 若问题仅影响本机正常运行，未跨越权限边界且不泄露数据，可按普通 bug 提交。

开发过程中也应遵守相同的边界：不得将凭据写入代码、日志或提交历史；renderer 不应接触凭据与数据库；如发现疑似泄露的密钥，应立即私下联系作者，不要先开公开 issue。

## 其他问题

- 使用与想法：[Discussions](https://github.com/Chang-Yo/Dela/discussions)
- 可复现的问题：[Issues](https://github.com/Chang-Yo/Dela/issues)
- 架构：本指南的[架构](#架构)；编码规则：[AGENTS.md](AGENTS.md)
