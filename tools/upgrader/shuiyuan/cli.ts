import { app } from 'electron';
import { recoverOnOriginalMachine } from './electron';
import { RecoveryError } from './recover';

const usage = `用法　pnpm recover:shuiyuan "<旧版 Dela 备份根目录>" "<已建空输出目录>"
请在原电脑上以原系统账户执行，使用备份中「应用数据/shuiyuan-snapshots」及 Windows 下的「应用数据/Local State」。
工具离线导出本地快照与未完成草稿，保留原文件。导出内容为明文，请选择私人目录。`;
const args = process.argv.slice(2);
if (args.length !== 2 || args.some((value) => !value || value.startsWith('-'))) {
  console.log(usage);
  app.exit(args.length === 1 && args[0] === '--help' ? 0 : 1);
} else {
  app.setName('Dela');
  recoverOnOriginalMachine(args[0]!, args[1]!)
    .then(({ files, failed }) => {
      console.log(`已导出 ${files.length} 份 Markdown。输出目录含明文，请妥善保管。`);
      if (failed.length) {
        console.error(
          `另有 ${failed.length} 份快照未能导出。请检查备份、系统账户和写入权限。原文件已保留。`,
        );
        app.exit(1);
      } else app.exit(0);
    })
    .catch((error: unknown) => {
      console.error(
        error instanceof RecoveryError
          ? error.message
          : '恢复失败。请检查备份及目录权限，原文件已保留。',
      );
      app.exit(1);
    });
}
