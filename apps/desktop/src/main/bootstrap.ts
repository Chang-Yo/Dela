// 在加载桌面模块之前选择入口。独立编辑器不会注册模型、自动化、SSH 或工具调用。
if (process.argv.includes('--no-agent') || process.env.DELA_AGENT === 'off') {
  void import('./editor');
} else {
  void import('./index');
}
