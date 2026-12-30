# 定制指南

基于 Dela 做自己的版本：接入自己学校的服务、增加模块、改名分发。贡献代码、把改动合回上游见[贡献指南](CONTRIBUTING.md)；依赖规则、改动落点与设计原则以其中的[架构](CONTRIBUTING.md#架构)一节为准，编码规则见 [AGENTS.md](AGENTS.md)。需要 TypeScript 与 React 基础；Electron 的两个进程与 IPC 在「模块」一节解释。

## 目录

- [架构](#架构)：目录分工、模块结构、启动顺序、注册口、Skills 与工具、数据位置。
- [本地开发](#本地开发)：环境、命令与数据目录注意事项。
- [新增模块](#新增模块)：九步流程。
- [替换校园层](#替换校园层)：只摘掉交大，或接入自己的学校。
- [构建与分发](#构建与分发)：改名、更新源、签名、许可。
- [与上游同步](#与上游同步)：fork 后合并上游改动。
- [常见报错](#常见报错)：提示的含义与处理。

## 架构

### 目录

| 目录          | 放什么                                                    | 判断                                                                                |
| ------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `src/core`    | Agent 内核：会话、工具、Skills、MCP、远程执行             | 宿主能力（文件路径、凭据、通知、网络）经 `hostPorts()` 取，不依赖 Electron 与 React |
| `src/ui`      | 设计系统与基础组件                                        | 业务组件放模块的 `view/`                                                            |
| `src/modules` | 通用模块                                                  | 交大不存在也有意义                                                                  |
| `src/sjtu`    | 交大模块                                                  | 离开交大就没有意义                                                                  |
| `src/app`     | 宿主与外壳：Electron 入口、数据库、IPC、preload、外壳界面 | 模块只能引用 `src/app/module.ts`                                                    |

`helper/` 是远程项目的 Go helper，`scripts/` 是开发与校验脚本，`vendor/` 是入库的二进制与许可证，`assets/`、`build/` 是图标与打包资源。

改动留在 `src/modules`、`src/sjtu` 或自建目录；必须改共享文件时只动两份清单，与上游合并时冲突最少。

### 模块

模块是一个目录，按需包含：

| 文件             | 作用                                                     |
| ---------------- | -------------------------------------------------------- |
| `index.ts`       | 主进程侧出口：`defineModule(...)` 与供其他模块调用的函数 |
| `contract.ts`    | 两侧共用的契约：通道、入参校验、页面参数类型             |
| `main/`          | 业务逻辑：学校接口、数据库、定时同步                     |
| `data/schema.ts` | 本模块的表与迁移                                         |
| `main/agent/`    | 内置工具或 MCP 服务                                      |
| `view/index.ts`  | 界面侧出口：`defineView(...)`                            |
| `view/` 下的组件 | 页面                                                     |

Dela 是 Electron 应用：它把浏览器与 Node 打包成一个桌面应用，运行时有两个进程。主进程是 Node 环境，负责文件、数据库、网络与 Agent；渲染进程是运行 React 的浏览器环境，只画界面。两边的函数不能互相调用，数据只能经 IPC（进程间通信）传递，跨边界的是拷贝。契约因此存在：它定义两侧共用的类型，入参在边界上校验一次。

**契约。** `contract.ts` 用 `defineContract(命名空间, 过程, 事件)` 声明过程：`input` 是 zod schema，`output` 只写类型。主进程用 `implement(contract, handlers)` 实现，调用前校验入参；界面用 `createClient(contract, window.dela?.bridge)` 调用。通道名为 `命名空间:过程名`，只在契约里写一次。

一次调用的路径：

```text
渲染进程
  jwcClient.notice(noticeId)
    通道名 'jwc:notice' → bridge.invoke
      preload 放行名单内的通道
──────────────────── IPC ────────────────────
主进程
  ipcMain.handle('jwc:notice')
    implement 先用 zod 校验入参
    getJwcNotice(noticeId)
  返回值原路返回，只承载类型
```

preload 是渲染进程与主进程之间的桥接层，通道名单由主进程按已注册的契约生成，页面脚本运行前同步取一次。模块进了清单，通道即放行；不在名单里的调用被拒绝，提示「该功能在当前版本中未启用」。

**推送。** 主进程 `emit(contract, '事件名', payload)` 发到所有登记过的窗口；界面在视图 `start()` 里 `subscribe(...)` 一次。事件与过程同名时，推送直接写入该过程的查询缓存。

**清单。** `src/app/modules.ts` 列主进程侧，`src/app/views.ts` 列界面侧，各一行 import 加一个数组项。只有一侧的模块只进一份清单，例如 `src/modules/search` 不进 `views.ts`。`src/sjtu/mail` 在两份清单里都要登记，去掉这两处引用后邮箱不再加载，原有的账户、邮件和草稿留在本机。

**页面参数。** 模块在自己的 `contract.ts` 里用 `declare module` 把页面参数追加到共享的 `NavTargets`，TypeScript 会把各模块的声明合并成一份：

```ts
declare module '../../app/module' {
  interface NavTargets {
    jwc: { noticeId: string };
  }
}
```

`navigate({ page: 'jwc', noticeId })` 是跳转的唯一方式，页面组件从 props 收到 `target`。

**工作台标签。** 标签种类（对话、笔记、预览、评审、终端）写死在 `src/app/renderer/workbench/registry.ts`，种类定义在 `src/core/protocol/workbench.ts`。新增种类属于新的跨模块概念，需要先讨论；功能优先做成带 `nav` 的页面。

### 启动顺序

主进程（`src/app/main/index.ts`）：

1. `provideHostPorts(electronPorts)` 注入宿主能力。
2. 旧版数据过渡，打开 `userData/dela.db`，按 core 与各模块的 `schema` 建表、跑迁移。
3. `registerModuleIpc(modules, …)` 注册契约处理器，生成 preload 名单。
4. 逐个调用 `module.register()`：登记 IPC、MCP 服务和内置工具。
5. 逐个调用 `module.start()`：后台同步与定时器，返回的函数在退出时调用。

`register()` 与 `start()` 的分界：冒烟测试（`pnpm smoke`）调用前者、不调用后者。登记放 `register()`，后台任务放 `start()`。

渲染进程（`src/app/renderer/main.tsx`）启动时逐个调用视图的 `start(navigate)`，外壳按 `views.ts` 装配界面。`defineView` 的声明式字段：

| 字段                                       | 出现在                                     |
| ------------------------------------------ | ------------------------------------------ |
| `pages` 中带 `nav` 的页面                  | 侧栏入口与「导航入口」开关，顺序即清单顺序 |
| `settings.credentials`、`settings.storage` | 设置页「连接」与「存储」分区的行           |
| `onboarding`                               | 首次启动向导的一步                         |
| `notices`                                  | 通知中心的来源名称与图标                   |
| `chatReplyActions`                         | 助手回复下方的操作                         |
| `leaveGuard`、`opensLink`                  | 离开确认；聊天内链接免除外链确认           |

### 注册口

模块协作的优先级：直接调用对方 `index.ts` 导出的函数；一个使用方对应多个提供方时由使用方开注册口；多个监听方时才用事件。注册表只在启动时写入，不做自动扫描。

现有的注册口：

| 用途                       | 调用                                                       | 引入自                               |
| -------------------------- | ---------------------------------------------------------- | ------------------------------------ |
| 内置 MCP 服务              | `registerBuiltinMcp(service)`                              | `src/core/capabilities/mcp`          |
| 本地 Agent 工具            | `registerBuiltinTool(tool)`                                | `src/core/capabilities/tools`        |
| Agent 读取的资源地址       | `registerResourceResolver(type, resolver)`                 | `src/core/capabilities/resources`    |
| 系统提示中的资料目录       | `registerContextDirectory({ id, label, directory })`       | `src/core/agent/context-directories` |
| 凭据的界面名称             | `registerSecretLabel(namespace, label)`                    | `src/core/ports`                     |
| 通知来源                   | `registerNoticeSource(source)`                             | `src/modules/notifications`          |
| 待办的外部来源             | `registerTaskSource(source)`                               | `src/modules/todo`                   |
| 全局搜索                   | `registerSearchProvider(provider)`                         | `src/modules/search`                 |
| 设置搜索                   | `registerSettingsSearch({ id, section, title, keywords })` | `src/modules/settings`               |
| 预览协议的内容             | `registerPreviewHost(hostname, host)`                      | `src/modules/workspace`              |
| 设置页统计与清理的缓存目录 | `registerCacheDirectory(pattern)`                          | `src/modules/settings`               |
| 不随备份导出的数据         | `excludeFromBackup(name)`                                  | `src/modules/settings`               |

这些注册口都在主进程 `register()` 中调用。用到多数注册口的例子见 `src/sjtu/canvas/index.ts` 与 `src/sjtu/shuiyuan/index.ts`。

表中没有需要的接入点时，直接调用通用模块 `index.ts` 导出的函数，或照现有写法在通用模块里加注册口（一个 Map 加一个函数）。不要引用其他模块的 `main/`、`view/` 内部文件，也不要写 SQL 读写别人的表。

### Agent Skills 与工具

Dela 自带的能力只通过内置工具或 MCP 服务注册。Skill 留给用户和项目使用，不再随应用写入。

每个校园模块独立登记一个 stdio MCP 服务，默认开启。参考 `src/sjtu/timetable/main/agent/`。服务标识与模块目录同名，`index.ts` 声明工具，`run.ts` 启动服务。`scripts/build-mcp.ts` 构建各自的入口。Dela 从同一份定义展示工具，首次使用时才启动对应进程。本地和远程项目会话均在本机调用校园服务。

Dela 启动或修改存储目录时，自动在 `~/.dela/mcp.json` 的 `mcpServers` 中登记内置服务。`delaBuiltin` 标识由 Dela 维护的条目，同名的手动配置原样保留。在 Magpie 的「MCP 服务器 → Agent 中已有」中可选择导入，也可以从 Dela「设置 → MCP」复制单个服务的 JSON。其他客户端使用本机的程序和数据路径，安装位置或数据目录改变后需核对已导入的配置。

登记内容不包含登录凭据。外部客户端可通过服务使用当前账号，请只向可信客户端分发。Dela 的开关只控制自己的会话，停用名单保存在 `~/.dela/config.json` 的 `disabledBuiltinMcp` 中。

升级时，Dela 会将 `~/.dela/skills` 下原先安装的 `academics`、`canvas`、`classroom`、`curriculum`、`document-reading`、`jcourse`、`mail`、`shuiyuan`、`todo` 技能目录整体移入回收站，包含自行修改或添加的文件。这些位置不再参与技能发现。自定义技能可放在其他目录名下，也可以放在 `~/.agents/skills` 或项目的 `.agents/skills` 下。

待办、工作区、资源读取等本地能力用 `registerBuiltinTool` 登记，待办的三个工具为 `todo_query`、`todo_save`、`todo_remove`。新工具会出现在 `tool_search` 的搜索范围里，模型在 `run_code` 内通过 `await tools.工具名(参数)` 取得返回对象。技能说明可以直接给出这种写法。详见[工具调用与配置](docs/agent-tools-plan.md)。

### 数据

| 位置                         | 内容                                                                                            |
| ---------------------------- | ----------------------------------------------------------------------------------------------- |
| `userData/dela.db`           | 唯一的 SQLite 库，按户主分：`app`（`workspace_settings`）、`core`（会话）、各带 `schema` 的模块 |
| `userData/<命名空间>.secret` | 模块凭据密文；加密密钥在系统钥匙串，桌面与内置 MCP 服务共用读写函数                             |
| `userData/<命名空间>.bin`    | 尚未迁移的 Electron 凭据；迁移成功后保留改名备份                                                |
| `userData` 其余目录          | 对话记录（`pi/sessions`）、聊天附件、邮件草稿、远端镜像、模块缓存                               |
| `~/.dela`                    | 模型服务与 MCP 的明文 JSON（`config.json`、`mcp.json`）与 `skills/`，固定在用户主目录           |

`data/schema.ts` 导出 `{ tables, migrations? }`，经 `defineModule` 的 `schema` 交给宿主：

- `tables` 只在模块首次出现时执行，写 `CREATE TABLE IF NOT EXISTS 表名`（`scripts/lint-tables.ts` 据此识别表归属）。
- 改表只写迁移：`migrations['YYYYMMDD-简述'] = (db) => {…}`，按日期各执行一次。库中出现代码不认识的迁移名时，应用拒绝启动。
- 模块 `id` 同时是数据库户主名，发版后不要改：改后模块被当成新户主，旧表沿用，它名下的迁移全部记为已执行。
- 只有表主人写自己表的 SQL，其他模块经 `index.ts` 导出的函数读写。
- 表名以模块 id 开头。`CREATE TABLE IF NOT EXISTS` 遇到重名不报错，两个模块会共用一张表。
- 少量设置用 `workspace_settings`，键以模块 id 开头，一个键只归一方。

迁移按日期而非序号命名，fork 与上游各加迁移不会撞号。

测试用 `src/core/test/host-mock.ts` 的 `provideTestHostPorts({ database: () => db })` 换内存库，再执行相关模块的 `schema.tables`。默认 `database()` 抛错，网络请求被拒绝。

## 本地开发

环境见贡献指南的[开发环境](CONTRIBUTING.md#开发环境)。`pnpm dev` 启动 Vite 开发服务器与 Electron：界面改动热更新，主进程与 preload 改动自动重启。

开发模式与已安装的 Dela 共用数据目录（Windows 为 `%APPDATA%\dela`），不能同时运行，开发版的操作直接落在真实数据上；改动表结构前先备份。

完整例子：`src/sjtu/jwc`。

| 命令               | 检查                                                              |
| ------------------ | ----------------------------------------------------------------- |
| `pnpm lint`        | 引用方向、表归属与设置键、样式 token、`ui` 约定、注释中的文件路径 |
| `pnpm typecheck`   | 类型；契约改名后所有调用方                                        |
| `pnpm test`        | Vitest                                                            |
| `pnpm build`       | 类型检查与三个入口的生产构建                                      |
| `pnpm smoke`       | 打包产物的启动、SQLite、渲染与 preload 隔离；需先 `pnpm build`    |
| `pnpm check`       | 格式、lint、构建、测试                                            |
| `pnpm package:dir` | 目录版打包，验证打包配置                                          |

## 新增模块

四条约定：

1. 改动集中在新目录，共享文件只动两份清单；新建顶层目录时加一行 `@source`，见「替换校园层」。
2. 契约先行：`contract.ts` 定下两侧的类型，改名时由编译器找出调用方。
3. 每步后跑 `pnpm lint`，它检查设计越界。
4. `tables` 只执行一次，`id` 发版后不能改。

以下以带页面、存表、进通知中心的「通知」模块为例。代码只保留形状，省略了 import 与辅助函数；完整实现见 `src/sjtu/jwc`（契约、主进程、界面）与 `src/modules/todo`（表）。

**第 0 步：位置。** 交大不存在也有意义放 `src/modules/<名字>/`，否则放 `src/sjtu/<名字>/`。

**第 1 步：契约。** 新建 `contract.ts`：

```ts
export const noticeContract = defineContract('notice', {
  list: { input: z.undefined(), output: z.custom<Notice[]>() },
});

declare module '../../app/module' {
  interface NavTargets {
    notice: { noticeId: string };
  }
}
```

`pnpm typecheck` 通过。

**第 2 步：主进程。** 业务函数放 `main/`，`index.ts` 接进契约：

```ts
export const noticeModule = defineModule({
  id: 'notice',
  schema: noticeSchema,
  ipc: implement(noticeContract, { list: listNotices }),
  register() {
    registerNoticeSource(noticeSource);
  },
});
```

**第 3 步：界面。** `view/NoticeView.tsx` 用 `createClient(noticeContract, window.dela?.bridge)` 与 TanStack Query 的 `useQuery` 取数；`view/index.ts` 导出视图：

```ts
export const noticeView = defineView({
  pages: { notice: { component: NoticeView, nav: { label: '通知', icon: Bell } } },
});
```

**第 4 步：清单。** `src/app/modules.ts` 加 import 与数组项，`src/app/views.ts` 的 `moduleViews` 相同。`pnpm dev` 后侧栏出现入口，页面能加载数据；`pnpm smoke` 通过。

**第 5 步：表。** 需要时新建 `data/schema.ts`，参考 `src/modules/todo/data/schema.ts`。启动后表已建好，`pnpm lint` 不报 `lint-tables`。

**第 6 步：凭据。** 用 `hostPorts().secrets.write(命名空间, 明文)` 写、`.read(命名空间)` 读，并 `registerSecretLabel(命名空间, '界面名称')`。凭据不写进数据库或 `~/.dela`。

**第 7 步：Agent 能力。** 可选。按「Agent Skills 与工具」写 `main/agent/` 并在 `register()` 登记；用 `tool_search` 核对工具名和参数。

**第 8 步：注册口。** 按注册口表登记需要接入的通用功能。

**第 9 步：测试。** 放源码旁或同目录 `test/`，用 `provideTestHostPorts` 提供内存库。`pnpm test` 通过。

## 替换校园层

**只摘掉交大。** 从两份清单删除指向 `src/sjtu` 的行。CI 用 `scripts/strip-sjtu.ts` 做同样的事，再跑类型检查、构建与冒烟。`src/sjtu/` 可以保留；删除前需处理 `scripts/workspace-smoke.ts`、`scripts/mcp-smoke.ts`、`pnpm smoke:shuiyuan` 的两个脚本、`.github/workflows/desktop-macos.yml`，以及 `globals.css` 中指向它的 `@source`。

> [!WARNING]
> 摘除模块后，其他客户端仍可能持有旧版的启动配置。使用同一个数据目录时，请在对应客户端停用这些服务。仅从模块清单移除登记不会删除本地数据，也不会移除构建目录里的服务入口。

**接入自己的学校。** 新建与 `src/sjtu` 平级的目录，结构照抄。`sjtu` 这个名字在以下位置写死，新目录需一并加入；不加不会报错，但会失去对应检查：

| 位置                                                    | 不加入的后果                                                                                  |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `src/app/renderer/styles/globals.css` 的 `@source`      | 新目录的样式类不生成 CSS（Vite 根目录为 `src/app/renderer`）                                  |
| `.oxlintrc.json` 中写有 `sjtu` 的规则                   | 新目录没有依赖方向检查，`core` 与 `app` 可反向引用                                            |
| `tsconfig.main.json` 的 `include`                       | 新目录的主进程侧文件不再显式纳入类型检查                                                      |
| `tsconfig.renderer.json` 的 `include`                   | 新目录中没有被页面入口直接或间接引用的界面和测试文件会漏掉类型检查                            |
| `scripts/build-mcp.ts`                                  | 新目录的 MCP 服务入口不会构建                                                                 |
| `.github/workflows/ci.yml` 的 `runtime`                 | 单独改动新目录的主进程或内置 MCP 服务时，CI 可能跳过桌面打包验证                              |
| `scripts/lint-tables.ts` 的 `ownerOf`                   | 新目录的所有表算同一个户主                                                                    |
| `scripts/strip-sjtu.ts` 与 `.github/workflows/test.yml` | 交大模块全删后 CI 摘除步骤失败；它只摘 `src/sjtu`，要让 CI 验证底座独立于所有学校需加入新目录 |

`scripts/refactor-metrics.ts` 与 `.github/workflows/pr-labels.yml` 中的 `sjtu` 只影响统计与标签。

模块将资料添加到本地项目时，自行获取内容并写入用户选定的目录。Canvas 课程文件复制为独立文件，水源楼层导出为 Markdown 和配套资源。通用文件树直接读取目录。

登录态参考 `src/sjtu/campus`：课表、课堂视频、水源共用一个持久会话分区，浏览器登录后把 Cookie 加密保存，内置 MCP 服务通过普通 Node 函数读取；旧 `campus-session.bin` 在首次启动时迁移并保留备份。模块管理自己的凭据，公共加密读写位于 `core/data/credentials.ts`。校园模块的桌面入口可以使用 Electron；脚本依赖的 `runtime.ts` 入口保持为普通 Node 代码。

通用模块不能两行删除：宿主直接引用 workspace、terminal、remotes、search、settings，工作台标签引用 chat、note、preview、terminal 的视图。`docs/privacy.md` 列出数据发往交大的服务器，替换后需按自己的学校重写。

上游暂不建高校兼容层，出现第二所学校后再提炼共性（见贡献指南设计原则「不提前抽象校园」）。要把自己学校的支持合回上游，先提 issue 对齐目录结构。

## 构建与分发

### 身份

在仓库中搜 `Dela` 与 `io.dela.desktop`。影响功能的几处：

| 位置                                                                                                                                                                                      | 改动                                             | 不改的后果                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | --------------------------- |
| `electron-builder.yml`                                                                                                                                                                    | `appId`、`productName`、`icon`                   | 安装包与可执行文件仍为 Dela |
| `build/installer.nsh`                                                                                                                                                                     | `io.dela.desktop`（自启注册表值名）与 `Dela.exe` | 自启动项名字或路径错误      |
| `src/app/main/index.ts`                                                                                                                                                                   | `app.setAppUserModelId(...)` 与 `appId` 一致     | Windows 通知无法识别应用    |
| `package.json` 的 `name`                                                                                                                                                                  | 数据目录名，见下                                 | 与官方版共用数据            |
| `assets/` 图标、`src/app/renderer/index.html` 标题、`src/app/main/storage.ts` 默认工作目录、`src/modules/onboarding/view/IntroSequence.tsx`、`src/modules/settings/view/AboutSection.tsx` | 用户可见的图标与文字                             | —                           |

> [!WARNING]
> 数据目录名取自 `package.json` 的 `name`（现为 `dela`，Windows 上即 `%APPDATA%\dela`），与 `productName` 无关。只改 `productName` 的版本仍与官方版共用 `dela.db`：两者不能同时运行；给已有模块加了迁移后，另一边会提示「数据库由更新版本的 Dela 创建」并拒绝启动。
>
> `~/.dela` 固定在用户主目录（`src/core/config-files.ts` 的 `configDirectory()`），与产品名无关。两个版本共用该目录中的配置与用户技能。

### 更新源

> [!WARNING]
> `electron-builder.yml` 的 `win.publish` 与 `mac.publish` 指向作者的 CDN，打包时写入安装包的 `app-update.yml`；`src/modules/update/main/updater.ts` 的 `DOWNLOAD_PAGE_URL` 是作者的下载页。原样打包的版本会检查作者的更新源：作者版本更高时，用户确认下载并安装后得到官方 Dela，fork 的功能消失。更新需要用户确认，但用户未必意识到装回了官方版。谁控制该地址，谁就能向用户推送安装包。

更新源有两种做法：

- **自己的更新源。** 两处 `publish.url` 换成自己的 HTTPS 地址，放置安装包、`latest.yml`（Windows）或 `latest-mac.yml`（macOS）与 `.blockmap`。electron-updater 只比较版本号，并按 yml 中的 sha512 校验。
- **不提供应用内更新。** 删除两处 `publish`，并让 `updater.ts` 的 `updatesAvailable()` 返回 `false`。设置页显示「当前平台暂未提供应用内更新」，无按钮，无后台检查。只删 `publish` 不够：更新模块仍在，检查会失败并留下「重试」，后台检查每两小时报错一次。

更新模块不能从清单中删除，外壳引用了它的界面组件。

### 平台与签名

只发布 Windows x64 与 macOS arm64。Windows 包不签名（与上游一致），用户会看到 SmartScreen 提示。macOS 包在 CI 中用 Apple 证书签名并公证（`.github/workflows/release.yml`）；没有这些凭据，用户需要手动放行 Gatekeeper。本地打包用 `pnpm package:dist`（安装包）或 `pnpm package:dir`（目录版），macOS 包只能在 macOS 上打。

推送 `v*` 标签触发 `release.yml`，它要求签名凭据与「CI required」检查通过；fork 中先禁用或改写。

### 许可与条款

GPL-3.0-or-later：分发自己的版本时以同样许可提供对应源码，保留 `LICENSE` 与 `LICENSES/`。以下为仓库文档中的约定，不构成法律意见：

- [使用条款](docs/terms.md)第 7 条：名称、图标与界面设计归开发者所有。第 12 条：第三方修改或分发的版本，开发者不提供支持与更新。
- [功能边界](docs/what-we-not-do.md)允许自行 clone 加入自己的代码，新增功能引起的纠纷由你承担。
- `docs/terms.md` 与 `docs/privacy.md` 按上游编写，自己的版本需按实际重写。

## 与上游同步

- 从 `dev` 拉取，上游的 PR 都合到 `dev`。
- 改动集中在新目录；两份清单中每个模块只有一行 import 与一个数组项，不调整顺序。
- 通用模块不改；需要接入点时加注册口，改动小、易合并，也适合提回上游。
- 改了已有模块的表结构时，迁移按日期命名不会与上游撞号，但此构建与官方版不能共用数据目录，仍应改 `name`。
- 遵守 `AGENTS.md`，AI 辅助的改动同样适用。

## 常见报错

主进程的报错出现在 `pnpm dev` 的终端；渲染进程的运行时错误由开发时的错误覆盖层显示在窗口里。

| 提示                                                               | 原因                                                                                               | 处理                                                     |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 该功能在当前版本中未启用                                           | 通道不在 preload 名单：模块未进 `modules.ts` 或过程未写进契约；跳转页面时出现是页面未进 `views.ts` | 检查两份清单                                             |
| 未登记的事件：X                                                    | 订阅了契约 `events` 中未声明的事件                                                                 | 在 `defineContract` 第三个参数中声明                     |
| 请在 Dela 桌面端使用                                               | `createClient` 的 bridge 为 `undefined`，通常发生在测试中                                          | 测试中 mock 客户端或传入 bridge                          |
| 宿主端口尚未注入                                                   | 主进程代码在没有宿主的环境中运行                                                                   | 测试用 `provideTestHostPorts`；脚本先 `provideHostPorts` |
| 数据库由更新版本的 Dela 创建，请升级到最新版本                     | 库中有当前代码不认识的迁移名：旧构建打开新数据，或共用数据目录的构建各加了迁移                     | 用新构建打开，或改 `name`                                |
| 数据库格式不受支持，请使用当前版本创建的数据目录                   | 库的 `user_version` 与当前版本不符                                                                 | 同上                                                     |
| 无法读取 X 类型的资源：对应的功能在当前版本中未启用                | 没有模块登记该地址类型的解析器                                                                     | `registerResourceResolver`                               |
| 资料前缀 X 与 Y 重叠，sourceId 无法确定归属                        | 两个来源的前缀互为前缀                                                                             | 换前缀（主进程与界面各检查一次）                         |
| 模块之间只通过对方的 index.ts、contract.ts 或 view/index.ts 引用。 | 引用了其他模块的 `main/`、`data/` 内部文件，或主进程侧引用 `view/`                                 | 改用对方 `index.ts` 导出的函数                           |
| 模块只能引用 app/module.ts。                                       | 引用了 `src/app` 的其他文件                                                                        | 查注册口表，通常需要新的接入点                           |
| 有 N 处 SQL 直接读写别人的表，请改用表主人 index.ts 导出的函数     | 写了不属于自己的表                                                                                 | 经表主人导出的函数读写                                   |
| workspace_settings 的同一个键被多方使用                            | 设置键冲突                                                                                         | 键以模块 id 开头                                         |
