# 我的 Dela 应用

在 Node.js 24 中运行 `npm install` 和 `npm run pack`。在 Dela 的应用管理页选择 `artifacts/` 下的 `.delaapp` 文件安装。打开应用保存一条速记，重新进入后文字仍在。这个模板不申请额外权限。

- 界面使用 `@kynthos/ui`。执行 `npm run ui:doctor` 检查样式和 React 版本，`npx kynthos list` 列出可以使用的组件。`src/view/style.css` 只需引入一次库样式。
- 从 `src/api.ts` 查看所有页面与后端接口。在 `dela.app.json` 中设置应用名称、唯一标识、入口和权限。
- `src/view/main.tsx` 负责显示和保存。`src/server/index.ts` 校验输入并向 Agent 提供只读的 `read_note` 工具。`skills/notes/SKILL.md` 说明何时使用工具。只有启用了对应能力的会话才能读取。
- `npm run check` 检查类型。`npm run build` 构建前后端并验证清单。`npm run dev -- --executable "Dela 可执行文件路径"` 在隔离的开发资料目录启动。使用 Electron 源码调试时另传 `--app "Dela 源码目录/apps/desktop"`。

同一应用升级须保留签名私钥。首次打包会在用户目录 `.dela-dev/keys` 生成密钥，请单独备份，切勿提交。页面输入需要在后端验证。不要通过页面、日志、速记或 MCP 返回凭据，后端使用 `api.secrets`。仅安装可信作者的本地后端，它按当前用户权限运行。

[宿主接口和权限](https://github.com/Chang-Yo/Dela/blob/v4/docs/apps.md) · [完整应用](https://github.com/Chang-Yo/Dela-Apps)
