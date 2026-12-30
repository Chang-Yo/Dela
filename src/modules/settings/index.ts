// 设置：偏好读写、条款接受记录、导出本机数据与缓存清理。设置页在 view/，依赖外壳的分区由 app/renderer/settings 注入。
import { BrowserWindow, type WebContents } from 'electron';
import { mkdirSync } from 'node:fs';
import { defineModule } from '../../app/module';
import { getAgentInstruction, setAgentInstruction } from '../../core/agent/instruction';
import { resetMcpConnections } from '../../core/capabilities/mcp';
import { cleanupLegacySkills } from '../../core/capabilities/skills';
import { currentLogChannel, currentLogLevel, logDirectory } from '../../core/observability';
import { hostPorts } from '../../core/ports';
import { implement } from '../../core/protocol/contract';
import { settingsContract } from './contract';
import { settingsSchema } from './data/schema';
import { exportUserData } from './main/backup';
import { cacheSize, clearCaches } from './main/cache';
import { recordConsent } from './main/consent';
import {
  feedbackHistory,
  feedbackImages,
  readFeedbackReply,
  refreshFeedback,
  submitFeedback,
} from './main/feedback';
import {
  getKeybindingOverrides,
  getTaskNotificationPrefs,
  normalizeFontSize,
  readSetting,
  resetKeybindingOverrides,
  savedAgentProxy,
  savedCustomWallpaper,
  savedEditorFontSize,
  savedFontFamily,
  savedFontSize,
  savedIcon,
  savedTheme,
  savedWallpaper,
  savedZoom,
  setKeybindingOverrides,
  setTaskNotificationPrefs,
  setWallpaper,
  writeSetting,
} from './main/prefs';
import { openAtLogin, setOpenAtLogin, setTheme, setZoom } from './main/system';
import { openWithMenu, setOpenWithMenu } from './main/shell-menu';
import { reportDailyOpen, setUsageStatistics, usageStatistics } from './main/usage';

export { reportDailyOpen };
export { excludeFromBackup, exportUserData } from './main/backup';
export { registerCacheDirectory } from './main/cache';
export { hasConsented } from './main/consent';
export {
  getKeybindingOverrides,
  readSetting,
  savedAgentProxy,
  savedIcon,
  savedTheme,
  savedZoom,
  writeSetting,
} from './main/prefs';
export { applyTheme } from './main/system';
export { registerSettingsSearch } from './main/search-index';
export { settingsSearch } from './main/search';
export { notifyRunFinished } from './main/task-notify';

export const settingsModule = defineModule({
  id: 'settings',
  schema: settingsSchema,
  async migrateFiles() {
    const key = 'retired-builtin-skill-directories';
    if (readSetting(key) === '1') return [];
    const failures = await cleanupLegacySkills();
    if (!failures.length) writeSetting(key, '1');
    return failures;
  },
  ipc: implement(settingsContract, {
    theme: savedTheme,
    setTheme,
    wallpaper: savedWallpaper,
    customWallpaper: savedCustomWallpaper,
    setWallpaper,
    icon: savedIcon,
    setIcon: (icon) => {
      writeSetting('icon', icon);
      return icon;
    },
    zoom: savedZoom,
    setZoom,
    fontSize: savedFontSize,
    setFontSize: (value) => {
      const size = normalizeFontSize(value);
      writeSetting('font-size', String(size));
      return size;
    },
    contentFont: () => savedFontFamily('content-font'),
    setContentFont: (family) => {
      writeSetting('content-font', family);
      return family;
    },
    codeFont: () => savedFontFamily('code-font'),
    setCodeFont: (family) => {
      writeSetting('code-font', family);
      return family;
    },
    editorFontSize: savedEditorFontSize,
    setEditorFontSize: (size) => {
      writeSetting('editor-font-size', String(size));
      return size;
    },
    openAtLogin,
    setOpenAtLogin,
    usageStatistics,
    setUsageStatistics,
    openWithMenu,
    setOpenWithMenu,
    submitFeedback,
    feedbackHistory,
    feedbackImages,
    readFeedbackReply,
    refreshFeedback,
    taskNotifications: getTaskNotificationPrefs,
    setTaskNotifications: setTaskNotificationPrefs,
    keybindings: getKeybindingOverrides,
    setKeybindings: setKeybindingOverrides,
    resetKeybindings: resetKeybindingOverrides,
    instruction: getAgentInstruction,
    setInstruction: setAgentInstruction,
    agentProxy: savedAgentProxy,
    setAgentProxy: (proxy) => {
      writeSetting('agent-proxy', JSON.stringify(proxy));
      resetMcpConnections();
      return proxy;
    },
    recordConsent: () => {
      recordConsent();
      void reportDailyOpen();
    },
    exportData: () => {
      const client = hostPorts().workspaceClient();
      return exportUserData(client && BrowserWindow.fromWebContents(client as WebContents));
    },
    cacheSize,
    clearCache: clearCaches,
    logInfo: () => ({
      directory: logDirectory(),
      channel: currentLogChannel(),
      level: currentLogLevel(),
    }),
    openLogDirectory: async () => {
      const directory = logDirectory();
      mkdirSync(directory, { recursive: true });
      await hostPorts().desktop.open(directory);
    },
  }),
});
