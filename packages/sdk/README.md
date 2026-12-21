# @dela-agent/sdk

Dela 应用开发接口和签名工具。

在 Node.js 24 上运行 `npx @dela-agent/create-app@latest my-notes` 即可生成包含全部宿主 API 的项目。也可以在现有项目安装 `npm install @dela-agent/sdk`。

| 入口                                         | 用途                                                               |
| -------------------------------------------- | ------------------------------------------------------------------ |
| `@dela-agent/sdk`                            | `AppContext`、`AppBackend` 等公共类型                              |
| `@dela-agent/sdk/client`                     | 页面等待 `ready`，访问 `host` 和 `backend`                         |
| `@dela-agent/sdk/runtime`                    | `startApp` 启动后端，`call` 处理页面操作，`provide` 只处理宿主请求 |
| `@dela-agent/sdk/manifest`、`/contributions` | 校验应用清单、通知、资料和待办                                     |
| `@dela-agent/sdk/signing`、`/channel`        | 包签名与进程通信                                                   |

`dela-app build` 用 Vite 8、@vitejs/plugin-react 6 与 @tailwindcss/vite 4 构建标准模板并校验。自带构建步骤的应用可直接运行 `dela-app check`。`dela-app pack` 生成可安装包，`--key` 指定已有的 Ed25519 私钥。请单独备份首次生成的签名私钥，保留应用 ID 和签名才能更新。

凭据只在后端通过 `ctx.secrets` 读写。页面输入须在后端验证。请勿把凭据、环境文件和开发数据放入 `dist/`、`assets/` 或 `skills/`，这些目录会随应用发布。

[宿主 API 与权限](https://github.com/Chang-Yo/Dela/blob/v4/docs/apps.md) · [应用源码](https://github.com/Chang-Yo/Dela-Apps)
