# Dela 应用

先在 [Dela Apps](https://github.com/Chang-Yo/Dela-Apps) 查看课堂视频的完整实现。安装 [1.0.0](https://github.com/Chang-Yo/Dela-Apps/releases/tag/v1.0.0) 需要支持 API 1 的 v4 桌面版和交大校园连接。在「应用」中点「从本地安装」，核对版本、发布密钥指纹和授权。

## 入口

一个应用包可以只提供 Skill、MCP 服务或页面。清单 `dela.app.json` 中的 `contributes.views` 声明页面。`primaryNavigation.view` 可指定其中一个作为主导航入口。用户在「自定义导航」中决定是否显示。页面自行处理内部切换。只有明确打开文档时才使用工作台文件标签。

[课堂清单](https://github.com/Chang-Yo/Dela-Apps/blob/v1.0.0/apps/sjtu-classroom/dela.app.json) 只申请一个入口。页面、Agent 工具共用应用后端和用户登录，用户可以只停用 Agent 访问。旧版内置课堂技能只在文件完全匹配已知版本时归档，已修改的副本请自行检查，避免重复加载。

## 通用会话

安装应用或启用资料库不会把它的目录、技能介绍、工具列表加入通用会话。用户主动用 `@` 引用文件时，才加入选中的引用。需要课堂文稿等服务时，Agent 可用 `tool_search` 按关键词查找匹配的技能和工具，再用 `skill` 读取说明。这个过程会把匹配结果、实际调用的返回内容带入该会话。关闭 Agent 接入会阻止后续调用，已发送的历史消息照常保留。

个人指令、用户自己安装的技能和手动配置的 MCP 仍遵守用户设置。本地项目沿用项目规则。远程项目不会获得电脑上安装的应用。

## 开发与验证

1. 用 `pnpm build:sdk` 构建 [SDK](../packages/sdk/src/index.ts)，`pnpm --dir packages/sdk pack` 导出可供应用仓安装的包。开发应用无需引用桌面源码。清单的字段和限制见[校验规则](../packages/sdk/src/manifest.ts)。
2. 应用构建到 `dist/`。在应用目录执行 `pnpm exec dela-app check`，然后执行 `pnpm exec dela-app pack`。打包包含清单、`dist/`、`assets/`、`skills/` 和签名。默认私钥位于 `~/.dela-dev/keys/`，应单独备份。可用 `--key` 指定已有私钥。
3. `pnpm exec dela-app dev --executable <Dela路径>` 使用隔离的开发配置。用 Electron 开发时再加 `--app <桌面工程目录>`。需要先构建桌面。每次调试重新构建应用。
4. 在 Dela 根目录用 `pnpm smoke:apps <课堂安装包路径>` 验证实际交付包。这项检查在临时配置中执行包的代码，请使用可信的课堂发行包。

## 宿主开放什么

| 调用方     | 接口                                                       | 用途                                                                                                      |
| ---------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 页面       | `@dela/sdk/client` 的 `ready`                              | 获得页面参数、`host`、后端调用和事件订阅。页面在隔离的 iframe 中运行，无法直接调用桌面 IPC。              |
| 页面和后端 | `storage`、`workspace`、`editor`、`downloads`、`workbench` | 保存设置，读取或导出用户选择的文件，打开文档，管理下载，生成指向自己页面的引用。                          |
| Node 后端  | `@dela/sdk/runtime` 的 `startApp`                          | 获得 `AppContext`，可以使用应用私有密钥、授权连接和自己发起的本机 Agent 任务。`signal` 通知本次运行结束。 |
| Agent      | `skills`、`mcpServers`                                     | 服务可以由应用后端托管，也可以是独立的本机入口或 HTTPS 服务。桌面安装的能力只进入本机会话。               |

[桌面接入点](../src/modules/apps/main/runtime.ts) 从正在运行的应用确定身份。应用通过 `permissions.query` 查询已声明的权限，`permissions.request` 请求用户重新授权。校园连接分别授权读取和媒体请求，宿主管理 Cookie、换票及续期。需要独立保存密钥的应用后端使用 `secrets`。应用身份、发布密钥及关联账号共同决定私有数据的存放位置。

## 信任与回退

签名用于验证包内容和发布密钥一致。初次安装仍需判断来源。普通 Node 后端和本地工具拥有系统用户权限，可能读取、覆盖文件或直接联网。只安装信任的代码。即使仅提供技能，也应检查其中的指令和脚本。

安装确认后，声明的权限和本机 Agent 接入默认开启。更新会列出新增权限，同名应用不能用不同密钥覆盖。停用、撤权或回退会使原来运行中的宿主接口失效。回退保留已撤销的权限状态。卸载移除包和授权，保留私有数据、密钥和已导出的文件。已经传出的内容无法通过卸载收回。
