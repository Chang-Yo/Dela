# @dela-agent/workbench

Dela 的标签页、分栏与工作台布局。

在 React 19 应用导入 `@dela-agent/workbench/style.css`。样式表含 Kynthos 主题，可在页面根元素设置 `data-kynthos-theme="light"` 或 `"dark"`，Dela 品牌使用 `data-kynthos-brand="dela"`。在 React 根节点内挂载一次包中导出的 `<Toaster />`，以显示布局载入失败、工作组已满等提示。

`createWorkbenchLayout()` 创建互相隔离的布局状态。`Workbench` 接收宿主传入的页面和文件操作。可用 `walkGroups` 遍历分栏，`parseWorkbenchLayout` 校验保存的布局。

[独立示例](https://github.com/Chang-Yo/Dela/tree/v4/packages/workbench/demo)

## beautiful-ui

MIT License

Copyright (c) 2026 Shane Levine

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

[宿主 API 与权限](https://github.com/Chang-Yo/Dela/blob/v4/docs/apps.md) · [应用源码](https://github.com/Chang-Yo/Dela-Apps)
