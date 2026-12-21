# @dela-agent/app-host

Dela 应用包验签、安装和生命周期管理。

在 Node.js 24 中检查安装包，不执行其代码。

```js
import { inspectPackage } from '@dela-agent/app-host';
const pkg = await inspectPackage('./example.delaapp');
console.log(pkg.manifest.id, pkg.publisher, pkg.revision);
```

验签确认包内容与签名相符。发布者是否可信需要另行确认。`AppHost` 接受安装目录和应用激活函数，负责启停、授权、版本回退和卸载。`AppProcess` 可启动受信任的本地后端，该进程具有当前用户的文件与网络权限。桌面端提供的浏览器、文件和通知实现由宿主接入。

[宿主 API 与权限](https://github.com/Chang-Yo/Dela/blob/v4/docs/apps.md) · [应用源码](https://github.com/Chang-Yo/Dela-Apps)
