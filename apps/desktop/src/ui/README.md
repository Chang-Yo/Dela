# 桌面端界面组件

`apps/desktop/src/ui/` 存放桌面端多个模块共用的界面组合。一个模块独用的界面放在该模块的 `view/`。例如，新用户向导里的浏览器预览提示只在向导里用，就和向导放在一起。

## 选择组件

1. 先查安装的 `@kynthos/ui`。按钮、对话框、菜单、日期与时间选择器、进度条都直接从组件子路径导入。例如 `import { Button } from '@kynthos/ui/Button'`。组件支持的参数以已安装版本的类型声明为准。
2. 需要组合多个控件时，在实际使用的页面上组合。比如字号可以直接用 `NumberStepper`，页面缩放有指定的可选档位，所以用两个 `Button` 在档位之间切换。
3. 确实有多个调用方需要相同结构和行为时，再提取共用组件。跨桌面端、编辑器或内置扩展共用的工具放到`shared/src/`，通过 `@dela-internal/components` 中列出的子路径访问。例如 `shared/src/toaster.tsx` 负责安排提示何时出现和消失，外观由 Kynthos 的 Toast 提供。
4. `agent/` 负责会话的展示。业务逻辑由调用方处理，Markdown 的渲染结果用 `children` 传进来。这里不读取业务仓库，也不依赖协议类型。

## 使用约定

- 纯图标按钮使用 `size="icon-sm"` 等图标尺寸，写明 `aria-label`。按钮与同档文字按钮等高。
- `DialogContent` 默认提供关闭按钮。设置 `closeLabel="关闭"`，需要自定义位置时用 `hasCloseButton={false}` 和 `DialogClose`。关闭前要保存数据的对话框还需要处理 Esc 和点击外部。
- `Dialog` 和 `Sheet` 会把内容挂到页面上层。测试时从 `document` 查找 `[role="dialog"]`，再在这个对话框内定位输入框和按钮。
- 用元素的角色、名称和状态找控件。文件树通过 `button[aria-haspopup="menu"]` 找到每行的操作菜单，这样更换触发按钮的实现也可以正常右键打开。分段选择器使用 `aria-checked` 表示选中。
- 颜色、阴影、圆角、层级和时长沿用 Kynthos 以及仓库根目录 `styles/theme.css` 的语义样式。字号和尺寸使用可随根字号缩放的单位。正文用 `text-sm`，次要文字用 `text-xs`。
- 桌面主题由 `apps/desktop/src/renderer/shell/theme.ts` 同步到页面根的 `data-kynthos-theme`。强制浅色的向导及其挂到页面上层的菜单都要显式设置 `data-kynthos-theme="light"`，以便深色模式下保持一致。

## 本目录的组件

- 文件名用主导出名的短横线形式，如 `download-progress.tsx` 导出 `DownloadProgress`。用 `function` 声明组件，文件末尾统一导出。
- 界面组合只接受调用方需要的参数。需要透传的根元素用 `data-slot` 标识，`className` 最后经 `cn` 合并。样式变体用 `cva` 定义。
- 外观用 `variant`，尺寸用 `size`，语义色用 `tone`。受控状态用 `value` / `onValueChange`、`checked` / `onCheckedChange` 或 `open` / `onOpenChange`。
- 共享状态由调用方或已有的 Zustand 仓库管理。工具函数放 `lib/`，React Hook 放 `hooks/`。

## 外部网页

外部 HTML 统一通过 `shared/src/html-frame.tsx` 中的 `HtmlFrame` 显示。`pnpm lint` 会检查自行创建的 iframe。

- `HtmlFrame` 使用 DOMPurify 清理内容，限制网址协议，并统一设置沙箱和内容安全策略。
- 模块有特殊需求时通过 `transform` 改写已清理的文档，通过 `stylesheet` 传入样式。
- 内嵌页面的脚本负责图片懒加载、滚动定位，并上报内容高度、链接点击、图片放大和滚动位置。其余行为由外层决定。
