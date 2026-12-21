# @dela-agent/harness

可独立运行的 Dela Agent 内核与命令行。

使用 Node.js 24.22.1 或更新的 24.x。安装后执行 `npx dela-harness-demo --demo`，可用模拟模型验证读写、权限、会话恢复和工具调用记录。

```js
import { startHarness } from '@dela-agent/harness';
const agent = await startHarness({ data: './test-profile', project: './project' });
try {
  console.log(agent.version, agent.projectId);
} finally {
  await agent.close();
}
```

每个进程启动一个实例，使用独立的数据目录和已创建的项目目录。真实工具可以按用户权限读写文件并访问网络。远程项目应通过受信任的 SSH 通道连接。
[运行与远程配置](https://github.com/Chang-Yo/Dela/blob/v4/docs/remote-harness.md)

[宿主 API 与权限](https://github.com/Chang-Yo/Dela/blob/v4/docs/apps.md) · [应用源码](https://github.com/Chang-Yo/Dela-Apps)
