# 自动化任务的会话模型与导航改造计划

本文保留 2026-11-30 评审时的设计。V4.8 的代码已迁到 [自动化扩展](../extensions/automation)和[待办扩展](../extensions/todo)，下文沿用原始路径。

## 目标

1. 任务新增「每次运行都创建新会话」开关（默认开）；关闭后一个任务的所有运行续写同一个会话，历史连成一条线程。
2. 自动化页侧栏任务可展开查看运行记录（学习任务管理类应用的树形列表），替代主区顶部的任务名与运行选择器。
3. 删除自动化页主区头部（任务名 + 运行记录下拉），运行导航职责下沉到侧栏树，为将来主导航的「对话」栏目（按 session 展示）铺路。
4. 修复跳转：点击自动化会话（消息中心通知、搜索等）应进入自动化页并定位到对应任务与运行，而不是落入聊天页。

## 已确认的设计决策

- 开关默认**开**（每次新会话）：自动化任务通常需要干净上下文；需要连续线程的任务手动关闭。
- 侧栏子行**按会话分组**：每次实际执行保存一条 run，但展示按任务内的 `sessionId` 分组，一个会话一行，取该会话最近一次运行的开始时间与状态。隔离模式每次运行新会话，自然多条；共用模式自然一条。切换开关只影响后续运行，已有会话仍从侧栏可见可打开。
- 模型设置从**下次自动运行**生效：新会话用任务保存的模型与思考强度；复用会话时若这些设置有变化，先经现有会话切换逻辑应用新值，再发送指令，上下文不丢。
- 搜索**按任务注册一条**（任务标题），运行会话不逐条注册——搜索模块本有 `registerSearchProvider` 机制，mail、todo、settings、workspace 都在用。

## 现状事实（探索结论，实施前复核）

- `startRun` 每次运行 `insertSession(null, 'automation-sessions')` 造全新会话（`extensions/automation/index.ts`）。`askSession` 对已有 sessionId 再调用即延续同一份上下文（`packages/harness/src/agent/session/run.ts` 的 `ensureLive`），共用会话无需新机制；但运行中再 prompt 会变成插队 steer，共用模式需要互斥。
- automation 会话在 sessions 表没有分组列，唯一机器标记是 cwd 路径前缀 `<storage>/automation-sessions/<id>`；`listSessions`、`searchSessionTitles`、`archivedSessions` 都不过滤它们，所以会混进通用历史抽屉、全局搜索和归档列表。
- 跳转泄漏：通知 link 写死 `{page:'chat'}`（automation 注册的 `registerNoticeSource.link`）、全局搜索命中（`apps/desktop/src/modules/workspace/main/search.ts`）、ChatTab 内历史抽屉的 `openSession`。
- `automation_runs.sessionId` 外键 `ON DELETE CASCADE`：会话被删则对应 run 一并消失，「查最近 run 复用会话」天然自愈；反查 sessionId→taskId 也经此表。
- 隔离模式下并行运行（如每 2 分钟触发、单次执行超 2 分钟）现状可行；共用模式下并行会把两次指令搅进同一轮，必须互斥。
- 现成的会话切换逻辑是 `setSessionModel` / `setSessionEffort`（`packages/harness/src/agent/session/commands.ts`）：只改这个会话的模型，空闲实例就地切换、运行中实例标 stale 本轮用原模型；自带校验（提供商停用/缺 Key、模型不在列表、档位未勾选都会抛错）。注意 `setSessionModel` 会把思考强度清成 null——模型与强度都变时要先切模型再补强度。会话当前设置存于 sessions 行的 provider_id/model/effort 列，可直接比对。

## 改动清单

### 数据与主进程

- `extensions/automation/contract.ts`：taskSchema 加 `isolated: z.boolean()`，随 settings JSON 存储，**数据库零迁移**。
- `extensions/automation/index.ts`：
  - `tasks()` 读取补默认 `{ isolated: true, ...JSON.parse(settings) }`，兼容旧任务。
  - `startRun`：非隔离时复用该任务最近一次 run 的 sessionId（`ORDER BY startedAt DESC LIMIT 1`；查不到或会话已删则新建）；`storeModel` / `storeTitle` 仅真正新建时执行。
  - 复用会话的模型切换（从下次自动运行生效）：查 sessions 行比对 `provider_id/model/effort` 与任务设置；提供商或模型变了先 `setSessionModel`，随后若任务 effort 非空再 `setSessionEffort` 补上（`setSessionModel` 会清空 effort）；仅 effort 变则只调 `setSessionEffort`。切换抛错（模型服务已停用等）→ 本次 run 标 `failed`，原因写进 error，会话保持原设置不动。
  - 共用模式互斥：将复用的 sessionId 最近一次 run 仍为 `running` 时本次触发跳过、不写 run 行（跳过的触发没有实际执行）；隔离模式保持现状可并行。
  - `registerNoticeSource.link`：按 sessionId 反查 runs 得 taskId，返回 `{page:'automation', taskId, sessionId}`；查不到返回 null（通知不可点）。
  - `register()` 里注册任务搜索 provider（见下）。
- `extensions/automation/main/search.ts`（新文件，仿 `extensions/todo/main/search.ts`）：按任务名 LIKE 查 `automation_tasks`，一任务一条 hit：title=任务名，subtitle=已启用/已暂停 · 触发方式，target=`{page:'automation', taskId}`。
- `packages/harness/src/agent/session/store.ts`：三条查询排除 cwd 前缀 `automation-sessions` 的会话——`searchSessionTitles`（运行会话不逐条进搜索，由任务 provider 代表）、`listSessions`（通用池/历史抽屉）、`archivedSessions`（归档列表）；composer `#` 会话引用同步不再列它们。不碰 sessions 表结构。这是 core 行为变化：自动化会话从此只经自动化页（和未来「对话」栏目）呈现。
- `host/search/contract.ts` + `apps/desktop/src/modules/search/view/GlobalSearchDialog.tsx`：`SearchIcon` 联合类型加 `'timer'`，`groupIcons` 加 `timer: Timer`。

### 界面

- `extensions/automation/view/TaskEditor.tsx`：第三张卡加 Switch 行「每次运行都创建新会话」（`task?.isolated ?? true` 初始化），卡片变为：会话开关 / 发送到消息中心 / 桌面推送。
- `extensions/automation/view/index.tsx`：
  - 任务行加展开箭头（有运行记录才显示），单开手风琴默认收起；deep-link 带 taskId 时自动展开该任务。
  - 子行按会话分组：`runs`（state 查询本就按 startedAt 倒序）reduce 成 `Map<sessionId, 最近一次 run>`，一行为一个会话，显示该会话最近运行的时间与状态（复用 statusLabels）；点击子行 `select(taskId, sessionId)`，选中子行高亮。隔离与共用不写两套展示规则——分组规则天然覆盖两种模式；切换开关后历史 run 全部按此呈现，已有会话不消失。
  - 主区删除 `PanelHeader` + 运行记录 `Choice`；保留运行错误 Alert、ChatTab、两种 EmptyState、加载文案；选中会话后主区取该 sessionId 最近一次 run 的状态与 error（现 `runs.find(...sessionId) ?? runs[0]` 语义不变，倒序下 find 命中的即最近一条）。

### 不做的事

- 不动 sessions 表结构（无迁移）；不处理隔离模式的并行运行；不改 ChatTab「新对话」按钮跳出自动化页的既有行为；fork 行为、未来「对话」栏目如何展示 automation 会话，留给那一轮。

## 验证

- `pnpm typecheck`、`pnpm lint`、全量 `pnpm test`（关注 `apps/desktop/src/main/test/search.test.ts` 是否受排除规则影响）。
- 手动（`pnpm dev`）：
  - 旧任务（升级前创建）编辑器里开关显示为开、可正常保存与运行。
  - 默认开：跑两次 → 展开两条子行、各指向不同会话。
  - 关闭开关跑两次 → 只一条子行、两次指令在同一会话连续衔接；运行中再触发被跳过，且不新增 run 行。
  - 复用会话时修改任务的模型或思考强度 → 下次运行前生效（会话内模型标识变化），上下文仍在；把任务模型改成已停用的服务 → 该次 run 标失败、error 说明原因、会话设置不变。
  - 切换开关（任一方向）→ 侧栏已有会话照常显示、可打开；后续运行按新设置走。
  - 消息中心点自动化通知 → 进入自动化页并选中对应任务与运行。
  - 全局搜索任务名 → 「自动化」分组出一条任务 hit、点击进自动化页；「聊天对话」分组不再出现重复的运行会话；通用历史抽屉不再混入自动化会话。

## 提交拆分

1. `feat(automation): 任务会话可共用并下放运行导航到侧栏树`（contract + index + 两个 view + search provider + search icon）。
2. `fix(automation): 自动化会话跳自动化页、搜索按任务注册`（通知 link 与 core store 过滤；core 改动单独成条便于回溯）。

## 评审备注

以下两条细化了前文的实施与验收规则，以此处为准。

- **侧栏按会话分组。** 每次实际执行保存一条 run。侧栏按任务内的 `sessionId` 分组，每个会话只显示一行，取该会话最近一次运行的开始时间和状态。切换「每次运行都创建新会话」只影响后续运行，已有会话仍可从侧栏打开。
- **模型设置从下次自动运行生效。** 新会话使用任务保存的模型和思考强度。复用会话时，若模型服务、模型或思考强度有变化，就在发送任务指令前通过现有的会话切换逻辑应用新值，继续使用原会话的上下文。
