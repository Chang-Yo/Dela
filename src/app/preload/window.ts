import { ipcRenderer } from 'electron';
import type { RendererErrorReport, TrayAction, WindowApi, WindowState } from './api';
import { on, invoke } from './lib';

export const windowApi = {
  minimize: () => ipcRenderer.send('window:minimize'),
  toggleMaximize: () => ipcRenderer.send('window:toggle-maximize'),
  close: () => ipcRenderer.send('window:close'),
  quit: () => ipcRenderer.send('window:quit'),
  getState: () => invoke('window:get-state'),
  onStateChange: (listener: (state: WindowState) => void) =>
    on<WindowState>('window:state', listener),
  onTrayAction: (listener: (action: TrayAction) => void) =>
    on<TrayAction>('window:tray-action', listener),
  reportError: (report: RendererErrorReport) => ipcRenderer.send('window:report-error', report),
} satisfies WindowApi;
