# Dela 应用

校园功能由 [Dela Apps](https://github.com/Chang-Yo/Dela-Apps) 独立交付。本版搭配 V4.10 桌面工程。空白安装可直接编辑文件、运行本机 Agent 和使用远程项目。

## 安装与使用

1. 从「应用 → 获取应用」下载可信的 [`.delaapp` 发行包](https://github.com/Chang-Yo/Dela-Apps/releases/latest)。若下载了合集，请先解压。在「从本地安装」中可以多选，逐个确认来源、权限和发布密钥指纹。
2. 打开需要的应用登录。以课堂视频为例，同时安装「校园登录」和「课堂视频」，在前者完成登录，在后者播放或引用。每个模块使用一个当前账号。应用不自动接管旧版凭据。
3. 在「自定义导航」中选择常用入口。应用的 `contributes.views` 声明页面，`primaryNavigation.view` 可将其中一个加入主导航。仅含 Skill 或 MCP 服务的应用不占用导航位置。
4. 在「应用」中可单独关闭 Agent 接入、撤销权限、停用、回退或卸载。更新需用同一发布密钥。回退保留已撤销的权限状态。

默认允许本机 Agent 使用新安装的应用。通用会话不预先附带应用技能、工具列表和资料路径。Agent 可以用 `tool_search` 按需查找，再用 `skill` 读取说明。匹配结果、调用返回的内容与主动选择的 `@` 引用可能发送给当前模型。关闭接入会阻止后续调用，先前的消息仍然保留。远程项目不接入桌面安装的应用和本机账号。

升级前请备份。已知旧版校园技能在名称和文件指纹相符时不再自动加载。请自行检查改过的本机技能、个人指令和手动配置的 MCP。离线取回旧 Canvas 课件、邮件草稿和水源快照见[备份说明](../CONTRIBUTING.md)。

## 从零开发一个应用

在独立目录使用 Node.js 24。无需安装桌面源码。

```sh
npx @dela-agent/create-app@latest my-notes
cd my-notes
npm install
npm run ui:doctor
npm run pack
```

在 `artifacts/` 中找到 `local.my-notes-0.1.0.delaapp`。安装后从「应用」打开 my-notes，保存一句话。新建本机会话，让 Agent 使用速记工具读回它。重启后应当仍能读到。

- 先看模板 [src/api.ts](../packages/create-app/template/src/api.ts)。`pageApi` 和 `serverApi` 汇总页面与后端可用的全部运行接口，编辑器悬停方法名可查看参数和返回类型。
- 在 [dela.app.json](https://github.com/Chang-Yo/Dela-Apps/blob/main/apps/sjtu-classroom/dela.app.json) 声明入口、能力和所需权限。字段以[清单校验](../packages/sdk/src/manifest.ts)为准。模板只申请速记所需的能力。
- `npm run check` 检查类型。`npm run build` 构建并校验。`npm run dev -- --executable "Dela 可执行文件路径"` 在隔离的开发配置中启动。使用 Electron 调试时还要传 `--app "已构建的桌面工程目录"`。
- `npm run pack` 会构建、校验和签名。私钥默认位于 `~/.dela-dev/keys/`，请独立备份。可以用 `npm run pack -- --key "私钥路径"` 指定已有私钥。不要把凭据、配置或调试数据放进 `dist/`、`assets/` 或 `skills/`。

### 页面样式

脚手架直接安装 `@kynthos/ui` 和 `@kynthos/cli`。从 `@kynthos/ui/Button` 等子路径导入控件，在 [页面样式](../packages/create-app/template/src/view/style.css) 引入 `@kynthos/ui/kynthos.css`。`npm run ui:doctor` 可检查 React、样式和组件入口。每个应用在独立页面运行，需要带上自己的 CSS。SDK 在打包时将 Kynthos 许可写入 `dist/kynthos-license.txt`。只提供 Skill 或 MCP 的应用可以省去页面和前端依赖。

在本仓库调试时，Electron 对应 `apps/desktop/node_modules/electron`，`--app` 指向已构建的 `apps/desktop` 绝对路径。外部应用只使用 SDK 声明的接口。桌面端给内置扩展用的 `host/` 和 `shared/` 不属于 SDK。

## 可以调用哪些接口

| 使用位置           | 接口                                                                                      | 典型操作                                                                                                                      |
| ------------------ | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 页面               | `@dela-agent/sdk/client` 的 `ready`                                                       | 读取打开参数，调用自己的后端和订阅事件。页面在隔离的 iframe 中运行，不直接访问桌面 IPC。                                      |
| 页面和后端         | `permissions`、`capabilities`、`storage`、`workspace`、`editor`、`downloads`、`workbench` | 查询和申请授权，保存非敏感状态，打开用户选中的文件，下载，跳转到应用页面或生成引用。                                          |
| Node 后端          | `@dela-agent/sdk/runtime` 的 `startApp`                                                   | 从 `AppContext` 取得当前应用身份，管理凭据和登录窗口，请求已授权连接，发起本机 Agent 任务。收到 `signal` 取消通知后释放资源。 |
| 应用向宿主提供数据 | 清单 `contributes` 和后端 `provide`                                                       | 登记搜索、通知、任务、资料库、连接、项目菜单和启动行为。数据变化时调用 `invalidate`。可选扩展关闭后无需移除应用。             |
| 本机 Agent         | `skills`、`mcpServers`                                                                    | 服务可由应用后端托管，也可使用独立的本机入口或 HTTPS 服务。                                                                   |

[宿主](../apps/desktop/src/modules/apps/main/runtime.ts) 从运行实例确定调用方。不同应用之间使用同一发布者签名并显式声明的连接。比如课堂视频只拿到授权请求的返回值，登录应用管理 Cookie 和续期。后端用 `secrets` 保存敏感值。普通 `storage`、缓存和导出的文件可能是明文。

## 信任边界

签名验证包内容和发布密钥。首次安装仍需自行判断来源。**本地 Node 后端和 MCP 进程有当前系统用户的文件和网络权限。** 宿主授权只约束宿主接口。即使仅提供技能，也应检查技能中的指令和脚本。

停用、撤权或回退会使旧实例的宿主接口失效。卸载移除应用和授权，保留私有数据、凭据和已导出的文件。需要清除登录信息时，请先在应用中退出账号。已经发出的邮件、上传的文件和传给模型的内容无法通过卸载收回。

## 维护桌面和 SDK

`pnpm smoke:packages` 验证 npm 发布内容和脚手架。`pnpm smoke:app-host` 验证通用宿主。`pnpm smoke:apps-suite <十个安装包目录>` 在临时桌面配置中检查安装前、全装和全卸后的文件编辑、会话、导航、页面、技能和工具发现。此命令会运行包内代码，仅用于可信发行包。
