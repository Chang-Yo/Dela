# @dela-agent/editor

独立的 React 文本编辑器、Markdown 预览与草稿状态。

安装后导入 `@dela-agent/editor/style.css` 和 `@dela-agent/editor`。样式表含 Kynthos 主题，可在页面根元素设置 `data-kynthos-theme="light"` 或 `"dark"`，Dela 品牌使用 `data-kynthos-brand="dela"`。在 React 根节点内挂载一次包中导出的 `<Toaster />` 和 `<Lightbox />`，以显示保存提示和可缩放的原图。

使用 `createDocumentDrafts({read, saveNote})` 创建每个编辑器实例独立的草稿状态，通过 `EditorProvider` 提供文件操作给 `TextDocument`、`TextEditor` 与 `MarkdownPreview`。无需安装 Electron 或 Agent。

[在浏览器中独立运行的编辑器示例](https://github.com/Chang-Yo/Dela/tree/v4/packages/editor/demo)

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
