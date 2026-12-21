# @dela-agent/ui

用于 Dela 工作台与应用页面的 React 控件和主题。

使用 React 19 和 Tailwind CSS 4。组件按入口加载，例如 `import { Button } from '@dela-agent/ui/button'`。

```css
@import 'tailwindcss';
@import '@dela-agent/ui/tokens.css';
@import '@dela-agent/ui/base.css';
```

在根元素设置 `dark` 类即可使用深色主题。完整示例可运行 `npx @dela-agent/create-app@latest my-notes`。设计变量包含 beautiful-ui 的 MIT 授权内容，见包内 `dist/beautiful-ui.txt`。

[宿主 API 与权限](https://github.com/Chang-Yo/Dela/blob/v4/docs/apps.md) · [应用源码](https://github.com/Chang-Yo/Dela-Apps)
