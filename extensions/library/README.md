# @dela-agent/library

Dela 的可选资料库面板与资料来源组合。

调用 `createLibrary(sources)` 组合资料来源。每个 `LibrarySource` 提供前缀、列表、读取和复制到项目的操作。`createLibrary([])` 仅显示本地个人文件。面板使用 React 19，样式由应用的 Tailwind CSS 4 构建提供。需要在 CSS 中通过 `@source` 包含本包 dist 目录。

[宿主 API 与权限](https://github.com/Chang-Yo/Dela/blob/v4/docs/apps.md) · [应用源码](https://github.com/Chang-Yo/Dela-Apps)
