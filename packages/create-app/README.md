# @dela-agent/create-app

生成可安装的 Dela 应用项目。

需要 Node.js 24 和 npm。在空目录的上一级执行以下命令。

```sh
npx @dela-agent/create-app@latest my-notes --id my-lab.notes --name 速记
cd my-notes
npm install
npm run ui:doctor
npm run pack
```

在 Dela 应用管理页选择 `artifacts/my-lab.notes-0.1.0.delaapp`。写入并保存速记，重新打开页面即可读回。你的项目会包含独立页面、后端、一个只读 MCP 工具和一个 Skill。

页面直接引用 `@kynthos/ui` 的按钮、表单和文本域。运行 `npx kynthos list` 查看所有可用组件。

`src/api.ts` 列出页面和后端的全部 API。`dela.app.json` 管理权限和工作台入口。生成器拒绝写入非空目录，默认不安装依赖、不请求额外权限。首次打包后请备份用户目录下 `.dela-dev/keys` 中的私钥。

[宿主 API 与权限](https://github.com/Chang-Yo/Dela/blob/v4/docs/apps.md) · [应用源码](https://github.com/Chang-Yo/Dela-Apps)
