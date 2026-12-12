<div align="center">

<picture>
  <img src="assets/Dela_white_bg.png" alt="Dela" width="160">
</picture>

</div>

---

<div align="center">

**An Agent Harness designed for SJTUer**

</div>

<div align="center">

_The world keeps changing. Dela stays with you._

</div>

---

> [!IMPORTANT]
> 下载、安装或使用 Dela，即视为你已阅读并同意本项目的[使用条款](docs/terms.md)与[隐私条款](docs/privacy.md)。
> 如果你不同意其中部分内容，可以跳过对应服务的配置、不提供该项凭据，从而仅使用其余功能；如果你不同意全部条款，请停止使用并卸载本软件。
>
> Demo 演示与下载见 [Dela 官网](https://dela.changyo.me)。

Dela 是一款专门面向 SJTUer 的 Agent 产品。

Dela 的内核基于 Pi 构建，校园服务功能与学校服务器交互。账号凭据经系统钥匙串加密后保存在本机；模型服务相关信息以 JSON 文件保存在 `~/.dela`。数据默认保存在本地；主动使用项目云盘操作时，项目文件会上传到个人交大云盘。

## 功能概览

设置以弹窗打开，关闭后继续当前页面；中屏和宽屏下，主导航展开时悬停设置按钮可快捷切换主题、调整缩放。

**所有侧栏功能入口可在 “设置 > 通用 > 导航入口” 中隐藏。**

### 校园信息服务

- **Canvas 课程资料快捷预览**：利用 access token 同步课程资料，快捷查看和切换不同课件，还支持一键批量下载；「添加到项目」可将课件复制到所选本地项目的根目录，支持批量导出课件
- **校园邮箱**：支持交大邮箱和任意第三方 IMAP/SMTP 邮箱的收信与写信功能，还可以本地保存草稿
- **课堂视频回看**：支持在应用内查看自己的课堂视频回放，支持语音识别文稿跳转和录音稿导出，还支持将课堂视频全量缓存到本地；重新打开时从上次播放位置继续
- **课表**：通过教学信息网获取个人课表，只读显示学校的课程
- **水源社区（beta）**：通过 Discourse User API Key 安全授权，为您提供水源的另一种阅读体验，并且可以接入 Agent 被调用
- **全局搜索**：搜索内容跨项目、会话、邮件、课程资料和设置
- **TODO**：个人安排的唯一入口，每条可设截止、时段或全天；支持 Canvas 课程作业完成状态提醒；月视图支持“滑拽式”新建，可以在月历图和列表两种视图中切换

### Agent 功能

Dela Harness 基于 Pi 构建，可以作为一款通用 agent 产品使用，并且 Dela 在 Coding 领域进行了特别加强。

- **第三方接入**：支持导入第三方 skills、接入 MCP 服务器；本地与远端的技能目录、AGENTS.md 在下一轮对话前自动重新读取，读取失败时本次发送报错，历史对话保留
- **内置校园 skills**：Canvas、课表、水源和课堂语音文稿通过技能目录中的脚本执行，复用应用自带的 Node，无需另装运行时。脚本与界面共用本地数据和登录凭据，仅在本地会话提供；邮件等能力也可通过内置技能使用。
- **联网**：提供自定义的 `web_search` 工具接入（如 DeepSeek、Brave、Google，默认关闭，需自备 API KEY）与免费的 `web_fetch` 工具（默认开启）
- **文档读取**：填入自己的 MinerU Token 后，`read_document` 工具可以读取 PDF、Word、PowerPoint 与 Excel，保留公式与表格（文档会上传到 MinerU 解析，默认关闭）
- **上下文**：`@` 引用项目文件、`#` 引用同一项目里的其他会话，Agent 按需读取而不是整段塞进上下文；支持上传附件和选中回复添加评论，点击聊天图片可查看原图并缩放、拖动，旁问可以带着当前上下文临时提问而不进入主对话，也可以从任意一条回复分支出新会话
- **Agent 编排**：主 Agent 可以派出上下文独立、工具相同的子 Agent 并行处理子任务，子会话可在只读标签中查看，可在「设置 › 内置能力」中关闭；也可以读取同一项目内其他会话的对话，比如派子 Agent 总结另一个会话
- **文件编辑**：Agent 调用 `edit` 前，须用 `read` 成功读取目标文件，读取其中一段即可。重新加载会话、切换分支或成功压缩上下文后，需要重新读取。
- **异步执行**：长时间的命令（开发服务器、构建）和子 Agent 可以放到后台运行，结束后结果自动回到会话，Agent 会接着处理；运行中的后台任务显示在输入框工具栏，可随时停止。Agent 回答时还可以继续发送消息补充要求，消息在当前工具执行完后送达，送达前可撤回到输入框
- **Remote project**：把远端服务器目录登记为项目，通过 SSH 建立连接后，Dela 上传 helper runtime 维持本机与服务器之间的稳定通道，Agent 的读写与命令直接在服务器上执行，远端目录变化实时同步到文件树。
  共享 HOME 的多个节点可以分别建立连接，helper 运行状态按节点保存。远端 `@` 按输入内容查找项目文件；helper 发现项目的 `.agents/skills` 与远端 HOME 下的 `.dela/skills`、`.agents/skills`，只传技能目录信息，正文、脚本和资料留在远端按需读取。
- **会话导出**：会话顶部的「导出会话」可将当前分支保存为 ZIP，内含精简的 `session.jsonl` 聊天记录、图片、上传附件、文件引用和回复评论，可交给其他 Agent 接续工作；导出包含工具调用和结果，分享前请检查内容

### 工作台功能

- **标签与分栏**：项目与资料页统一采用单击文件预览、双击或编辑后保留的规则；固定标签排在前面并显示图钉。文件、聊天、终端和审阅标签均可拖动排序、跨组移动或拖到边缘分屏；同组排序时相邻标签提前让位，松手确认、取消复原，并支持系统减少动画设置。[标签栏预览](docs/images/workbench-tabs.png)。
- **项目云盘**：本地项目菜单和文件树顶部支持上传、拉取；「项目」标题旁的云朵按钮拉取全部已登记项目，并导入本机缺少的项目。按文件最后保存时间同步，较新的覆盖较旧的；时间相同时按操作方向覆盖，不自动传播删除。上传前检查云端项目上传时间，发现其他设备有后续上传时，须先拉取再上传。云盘目录直接使用项目名，同名视为同一项目，改名视为新项目。「设置 › 存储」中的启动自动拉取默认开启，会保留本地较新的文件。各设备系统时间需准确。默认排除版本库、依赖、常见构建缓存、凭据文件和符号链接；聊天记录、应用设置、空目录与远程项目不在同步范围内。请先保存编辑内容。 [设置项预览](docs/images/project-cloud-sync.png)。
- **文件整理**：在文件菜单中选择「移动到…」即可整理项目文件。旧版归档的文件可从「资料 → 文件 → 归档」打开。Canvas 课程仍可单独归档，在「资料 → 课程资料 → 往期与归档课程」中可以找到并恢复。
- **阅读与随记**：PDF 支持目录、划词高亮和高亮清单，标注单独保存在应用内；Markdown 预览支持标题目录。PDF 与聊天回复可划词保存到所属项目的 `Moments` 笔记，远程项目直接保存在远端目录；PDF 划词可解释选中的文字（带前后文），聊天回复划词可评注或旁问
- **Markdown 笔记编辑**：只读预览与源码编辑分开切换。预览支持数学公式、mermaid 流程图、文首 YAML front matter 表格和 GitHub 风格的提示块（如 `> [!NOTE]`）。点击链接可跳转到本页或其他 Markdown 文件的章节，也可在工作台打开项目文件和本机文件。本地与远端均可粘贴图片，按原格式保存在文档同级目录，重名时递增编号
- **文件编辑**：按内容识别文本文件，支持编辑 `.env`、`Makefile` 和无后缀日志等文件，超过 1 MB 时只读预览。切回 Dela 或 Agent 完成任务后会刷新文件，保留未保存的修改。在工作台中改名或移动文件后，各分栏保留原来的阅读位置、编辑模式和撤销记录。
- **内置终端**：跟随系统 shell（Windows 优先 PowerShell 7，macOS 为登录 shell），如果是 remote project 则默认为 ssh，默认继承项目目录作为启动路径

## 技术栈

![Electron](https://img.shields.io/badge/Electron-v44-47848F?style=for-the-badge&logo=electron&logoColor=white&labelColor=1F2328)
![React](https://img.shields.io/badge/React-v19-087EA4?style=for-the-badge&logo=react&logoColor=white&labelColor=1F2328)
![TypeScript](https://img.shields.io/badge/TypeScript-v7-3178C6?style=for-the-badge&logo=typescript&logoColor=white&labelColor=1F2328)
![Vite](https://img.shields.io/badge/Vite-v8-646CFF?style=for-the-badge&logo=vite&logoColor=white&labelColor=1F2328)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white&labelColor=1F2328)
![Pi](https://img.shields.io/badge/Pi-v1.1-1E293B?style=for-the-badge&logoColor=white&labelColor=1F2328)
![Go](https://img.shields.io/badge/Go-v1.22-00ADD8?style=for-the-badge&logo=go&logoColor=white&labelColor=1F2328)

## 下载安装

从 [Dela 官网](https://dela.changyo.me) 或 [GitHub Releases](https://github.com/Chang-Yo/Dela/releases/latest) 下载对应平台的安装包。Dela 支持应用内更新。

## 本地开发

从 `dev` 创建功能分支，贡献 PR 统一提交到 `dev`；只有仓库管理员可以发起 `dev` → `main` 的 PR。详见 [贡献指南](CONTRIBUTING.md#分支与合并流程)。

推荐使用 [`.node-version`](.node-version) 指定的 Node.js 与 [`package.json`](package.json) 的 `packageManager` 指定的 pnpm，兼容范围见 `engines`（本机可用 `. ./scripts/use-local-tools.ps1` 启用仓库内固定版本）：

```sh
pnpm install
pnpm dev
```

| 命令                | 用途                                                  |
| ------------------- | ----------------------------------------------------- |
| `pnpm dev`          | 启动开发服务器和窗口，监听主进程/preload 变更         |
| `pnpm build`        | 类型检查与 main/preload/renderer 三入口生产构建       |
| `pnpm test`         | Vitest 单元测试                                       |
| `pnpm smoke`        | Electron 内 SQLite、React 渲染与 preload 隔离冒烟检查 |
| `pnpm package:dist` | 生成 Windows 安装包                                   |

环境搭建、冒烟测试、代码组织约定与发布流程见 [贡献指南](CONTRIBUTING.md)。

## 文档

| 文档                                          | 内容                               | 读者           |
| --------------------------------------------- | ---------------------------------- | -------------- |
| [使用条款](docs/terms.md)                     | 软件性质、责任划分与免责范围       | 使用者         |
| [隐私条款](docs/privacy.md)                   | 数据存放位置与联网去向             | 使用者         |
| [更新日志](CHANGELOG.md)                      | 按版本分节的变更记录               | 贡献者         |
| [贡献指南](CONTRIBUTING.md)                   | 环境准备、测试、提交规范与发布流程 | 贡献者（先读） |
| [定制指南](CUSTOMIZING.md)                    | 架构、加模块、换学校、打自己的版本 | 二次开发者     |
| [功能边界](docs/what-we-not-do.md)            | 明确不做与需先讨论的功能           | 贡献者         |
| [安全策略](SECURITY.md)                       | 漏洞报告渠道、支持范围与安全边界   | 使用者、贡献者 |
| [Wiki](https://github.com/Chang-Yo/Dela/wiki) | 校园接口等开发资料                 | 贡献者         |

## 贡献者

![Contributors](https://contrib.rocks/image?repo=Chang-Yo/Dela 'Contributors')

## 许可

本项目以 GNU General Public License v3.0（GPL-3.0-or-later）发布，全文见 [LICENSE](LICENSE)。代码与素材版权归原作者所有。

## 赞助鸣谢

您可以前往 “设置 > 关于” 页面为作者提供赞助 🙏

<table>
  <tr>
    <td width="80" align="center" valign="middle">
      <img src="assets/sponsors/FRAMENEO_logo_black.png" width="44" alt="FRAMENEO logo">
    </td>
    <td valign="middle">
      <a href="https://www.frameneo.com/"><strong>FRAMENEO</strong></a><br>
      为 Dela 的软件包分发提供免费的高速 CDN 服务。
    </td>
    <td valign="middle">
      <a href="https://www.frameneo.com/">FRAMENEO Website</a>
    </td>
  </tr>
</table>
