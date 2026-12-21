import { contextBridge, ipcRenderer } from 'electron';

// 独立窗口只暴露文档调用。主进程仍逐项校验来源和参数。
contextBridge.exposeInMainWorld('dela', {
  bridge: {
    invoke(channel: string, input: unknown) {
      if (!channel.startsWith('editor:') && !channel.startsWith('document:'))
        throw new Error('编辑器未启用该功能');
      return ipcRenderer.invoke(channel, input);
    },
  },
});
