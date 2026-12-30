# Dela 的 Agent 怎么调用工具

## 哪些工具能直接调用？

箭头从调用者指向工具。实线表示工具启用后的默认路径，虚线表示可选的直调路径。

```mermaid
flowchart LR
    model([主会话模型])
    model --> lookup["tool_search　查工具用法<br/>read_skills　读技能说明"]
    model --> read["browser_read　读网页<br/>read_document　读文档"]
    model --> child["task　新建子会话<br/>task_append　追加指令"]
    model --> run["run_code<br/>用 JavaScript 组合工具"]
    run --> tools["内置工具 · 文件与命令等<br/>MCP 工具 · 如查询日历"]
    run --> manage["task_query　查状态<br/>task_output　读结果<br/>task_stop　停止任务"]
    model -. 可逐个开启 direct .-> manage

    classDef start fill:#203454,stroke:#203454,color:#ffffff
    classDef top fill:#eaf2ff,stroke:#7298d5,color:#173869
    classDef program fill:#116b60,stroke:#116b60,color:#ffffff
    classDef inner fill:#e4f5ef,stroke:#58a994,color:#114d44
    classDef optional fill:#fff2d7,stroke:#c28e38,color:#704712
    class model start
    class lookup,read,child top
    class run program
    class tools inner
    class manage optional
```

**`task` 和 `task_append` 只能由模型直接调用。** 查询、读结果和停止任务默认在 `run_code` 中执行，开启直调后两种方式都可用。

<details>
<summary>配置示例　只给 task_query 开启直调</summary>

把 `toolExposure` 合并到 `~/.dela/config.json`，保留已有字段。`direct` 增加直调，`deferred` 或省略则仅限程序调用。

```json
{
  "toolExposure": {
    "task_query": "direct",
    "task_output": "deferred",
    "task_stop": "deferred"
  }
}
```

主会话关闭「派发子 Agent」时，`task` 和 `task_append` 一起关闭，后台命令仍可管理。子 Agent 和旁问不能派发子任务。

</details>

**文档上传**　`read_document` 默认关闭，仅本地会话可用。调用时会将文档上传到 MinerU。

## 一次程序调用能做什么？

假设已接入日历服务，模型可以一次查完 Canvas 作业和日程，只拿回筛选结果。

```mermaid
flowchart TB
    goal(["作业截止前何时有空？"])
    goal -. 按需查工具 .-> canvas["tool_search<br/>dela-canvas 的名称和参数"]
    goal -->|已知用法| code["run_code · 执行一段程序"]
    goal -. 按需查工具 .-> search["tool_search<br/>日历工具的名称和参数"]
    canvas --> code
    search --> code
    code --> course["调用 Canvas MCP 工具<br/>读取作业截止时间"]
    code --> calendar["调用日历 MCP 工具<br/>读取已有日程"]
    course --> filter["程序筛掉冲突时段"]
    calendar --> filter
    filter --> result(["只把空档和失败项交给模型"])

    classDef top fill:#eaf2ff,stroke:#7298d5,color:#173869
    classDef program fill:#116b60,stroke:#116b60,color:#ffffff
    classDef inner fill:#e4f5ef,stroke:#58a994,color:#114d44
    classDef start fill:#203454,stroke:#203454,color:#ffffff
    class goal,result start
    class canvas,search top
    class code,filter program
    class course,calendar inner
```

`tool_search` 只在本次回复里给出工具用法，顶层工具清单保持不变。这样后续请求可以继续复用相同的提示词前缀。

<details>
<summary>查阅参数、返回值和执行范围</summary>

- `run_code` 直接给出常用文件和命令工具的参数与返回类型。待办、工作区、联网、会话读取等工具先列名称，MCP 先列服务。
- `tool_search` 用 `query` 查名称或关键词，用 `server` 限定 MCP 服务。返回名称、用途、参数、返回类型和调用写法。把 `nextOffset` 作为下一次的 `offset` 可继续翻页。
- `read_skills({ names: ["review"] })` 返回技能正文和相对路径的起点。用户点选的技能随消息加载。远端项目从远端读取技能和文件。
- 在程序里用 `await tools.read({ path: "note.txt" })` 读取文件。用 `Promise.allSettled` 保留部分成功结果，命令检查 `exit_code`，MCP 检查 `isError`。
- 用 `return`、`text`、`image` 或控制台输出交回内容。成功执行后，`store` 保存的 JSON 可在同一分支用 `load` 读取。
- 文件读写检查、快照和取消沿用会话规则。关闭技能只影响发现与加载。

</details>

**执行风险**　程序能通过文件工具和 Bash 修改或删除文件。停止执行不会撤销已完成的改动。

## 追加指令时，子 Agent 在做什么？

```mermaid
flowchart TB
    create["task · 新建子会话"]
    create -->|默认等它做完| sync["收到 taskId 和最终回复"]
    create -->|后台运行| async["先拿到 taskId<br/>子 Agent 继续工作"]
    sync -. 需要补充时 .-> append["task_append · 沿用原 taskId"]
    async -. 需要补充时 .-> append
    append -->|还在加载| pending["并入首条指令"]
    append -->|正在工作| running["加入当前轮<br/>不多占并发名额"]
    append -->|已经空闲| resume["保留历史<br/>在后台开始新一轮"]
    pending --> done(["完成后通知主会话"])
    running --> done
    resume --> done

    classDef top fill:#eaf2ff,stroke:#7298d5,color:#173869
    classDef inner fill:#e4f5ef,stroke:#58a994,color:#114d44
    classDef start fill:#203454,stroke:#203454,color:#ffffff
    class create,append,sync,async top
    class pending,running,resume inner
    class done start
```

`task_append` 只接收本会话派出的子 Agent 编号。后台命令也有 `taskId`，可以查询、读取输出和停止，完成后也会通知主会话。

<details>
<summary>看看聊天里如何显示追加指令</summary>

第一次算出亮纹间距为 2.40 mm，随后让同一个子 Agent 换一组数据复算。展开「补充指令」能看到这次的结果，点「打开」能看到两轮记录。

![示例对话中的补充指令和复算结果](agent-task-append.png)

</details>

<details>
<summary>任务参数与旧调用迁移</summary>

- 新建用 `task({ description, prompt, background })`。旧的 `task({ taskId, ... })` 续接方式改为 `task_append({ taskId, content })`。
- `tools.bash({ command, background: true })` 启动后台命令。管理工具只作用于当前父会话的后台任务，应用重启后列表清空。

| 工具                               | 作用                                                              |
| ---------------------------------- | ----------------------------------------------------------------- |
| `task_query({ taskId?, status? })` | 列出任务，可按编号和状态筛选                                      |
| `task_output({ taskId, offset? })` | 读取命令输出或子 Agent 回复，命令日志用字节位置 `nextOffset` 续读 |
| `task_stop({ taskId })`            | 停止命令或中止子 Agent 当前这一轮                                 |

</details>

<details>
<summary>设计参考、源码与验证</summary>

参考 MiniMax Code 技术报告第 3.2 至 3.4 节、任务工具设计和 [Pi Codemode](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/codemode.md)。Dela 复用 Pi 的 JavaScript 执行器和工具匹配算法。将多个工具组合在一段程序里调用，叫程序化工具调用（PTC）。

[会话与技能](../src/core/agent/pi.ts) · [执行与搜索](../src/core/agent/program-tools.ts) · [子 Agent](../src/core/agent/subagent.ts) · [后台任务](../src/core/agent/tasks.ts)

```sh
pnpm exec vitest run src/core/agent/test src/core/capabilities/test src/modules/remotes/main/test/remote-session.test.ts
```

这组测试使用本地模拟模型和真实 Pi，覆盖旧会话恢复、200 个工具的搜索与分页、文件操作、技能、图片、任务及取消。SSH 连接使用测试替身。要验证真实远端的技能读取，请按[远端测试说明](../CONTRIBUTING.md#本地测试)配置测试主机，运行 `pnpm test:remote`。

聊天记录保留父调用和子调用摘要。聊天轨迹展示与更细的前缀缓存策略留待后续调整。

</details>
