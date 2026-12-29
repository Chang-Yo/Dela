import { app, ipcMain, type WebContents } from 'electron';
import { z } from 'zod';
import { createLogger, startObservability, stopObservability } from '../../core/observability';

const MAX_RENDERER_REPORTS = 200;
const rendererErrorSchema = z.object({
  source: z.enum(['error', 'unhandledrejection', 'boundary']),
  name: z.string().max(256),
  message: z.string().max(4096),
  stack: z.string().max(16_384).optional(),
  componentStack: z.string().max(4096).optional(),
});

const crashLog = createLogger('crash');
const rendererLog = createLogger('renderer');

let cleanupListeners: (() => void) | undefined;

function reportedError({ name, message, stack }: z.output<typeof rendererErrorSchema>): Error {
  const error = new Error(message);
  error.name = name || 'Error';
  error.stack = stack ?? `${error.name}: ${message}`;
  return error;
}

function watchContents(contents: WebContents): void {
  contents.on('preload-error', (_event, _path, error) =>
    rendererLog.error('preload-error', { process: 'renderer', error }),
  );
  contents.on('unresponsive', () => rendererLog.warn('unresponsive', { process: 'renderer' }));
  contents.on('responsive', () => rendererLog.info('responsive', { process: 'renderer' }));
  contents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
    if (!isMainFrame || code === -3) return;
    rendererLog.error('load-failed', {
      process: 'renderer',
      message: description,
      data: { code },
    });
  });
}

export function startAppObservability(options: { smokeTest: boolean; startHidden: boolean }): void {
  stopAppObservability();
  const { electron, chrome, node } = process.versions;
  startObservability({
    home: app.getPath('home'),
    isPackaged: app.isPackaged,
    version: app.getVersion(),
    versions: {
      electron,
      chrome,
      node,
      platform: `${process.platform}-${process.arch}`,
      smokeTest: String(options.smokeTest),
      startHidden: String(options.startHidden),
    },
    captureConsole: true,
    installProcessGuards: true,
  });

  let reports = 0;
  let capped = false;
  const onWebContentsCreated = (_event: Electron.Event, contents: WebContents) => {
    watchContents(contents);
  };
  const onRenderProcessGone = (
    _event: Electron.Event,
    contents: WebContents,
    { reason, exitCode }: Electron.RenderProcessGoneDetails,
  ) => {
    if (reason === 'clean-exit') return;
    crashLog.fatal('render-process-gone', {
      process: 'renderer',
      data: { reason, exitCode, webContentsType: contents.getType() },
    });
  };
  const onChildProcessGone = (
    _event: Electron.Event,
    { type, reason, exitCode, name, serviceName }: Electron.Details,
  ) => {
    if (reason === 'clean-exit') return;
    crashLog.error('child-process-gone', {
      process: 'child',
      data: { type, reason, exitCode, name, serviceName },
    });
  };
  const onRendererError = (event: Electron.IpcMainEvent, payload: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame) return;
    if (++reports > MAX_RENDERER_REPORTS) {
      if (!capped) {
        capped = true;
        rendererLog.warn('error-report-capped', {
          process: 'renderer',
          data: { limit: MAX_RENDERER_REPORTS },
        });
      }
      return;
    }
    const parsed = rendererErrorSchema.safeParse(payload);
    if (!parsed.success) {
      rendererLog.warn('invalid-error-report', { process: 'renderer' });
      return;
    }
    const { source, componentStack } = parsed.data;
    rendererLog.error(source, {
      process: 'renderer',
      error: reportedError(parsed.data),
      ...(componentStack ? { data: { componentStack } } : {}),
    });
  };

  app.on('web-contents-created', onWebContentsCreated);
  app.on('render-process-gone', onRenderProcessGone);
  app.on('child-process-gone', onChildProcessGone);
  ipcMain.on('window:report-error', onRendererError);

  cleanupListeners = () => {
    app.off('web-contents-created', onWebContentsCreated);
    app.off('render-process-gone', onRenderProcessGone);
    app.off('child-process-gone', onChildProcessGone);
    ipcMain.off('window:report-error', onRendererError);
  };
}

export function stopAppObservability(): void {
  cleanupListeners?.();
  cleanupListeners = undefined;
  stopObservability();
}
