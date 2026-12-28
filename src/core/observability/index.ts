import { formatWithOptions } from 'node:util';
import { hostPorts } from '../ports';
import {
  isLogFile,
  JsonlLogger,
  resolveCapturePayloads,
  resolveLogChannel,
  resolveLogDirectory,
  resolveLogLevel,
  type LogChannel,
  type LogFields,
  type LogLevel,
  type LogLimits,
  type LogRecord,
  type RunMarker,
} from './logger';
import {
  clip,
  errorCode,
  protectCredentialValue,
  protectSecret,
  Redactor,
  REDACTED,
  safeUrlHost,
} from './redact';

export {
  clip,
  errorCode,
  isLogFile,
  JsonlLogger,
  protectCredentialValue,
  protectSecret,
  Redactor,
  REDACTED,
  resolveCapturePayloads,
  resolveLogChannel,
  resolveLogDirectory,
  resolveLogLevel,
  safeUrlHost,
  type LogChannel,
  type LogFields,
  type LogLevel,
  type LogLimits,
  type LogRecord,
  type RunMarker,
};

export interface ObservabilityRuntime {
  readonly logger: JsonlLogger;
  readonly channel: LogChannel;
  readonly level: LogLevel;
  readonly directory: string;
  readonly capturePayloads: boolean;
  readonly previousRun: RunMarker | undefined;
  stop(): void;
}

export interface StartObservabilityOptions {
  home: string;
  isPackaged: boolean;
  version: string;
  versions?: Record<string, string>;
  env?: NodeJS.ProcessEnv;
  limits?: Partial<LogLimits>;
  captureConsole?: boolean;
  installProcessGuards?: boolean;
  target?: Pick<NodeJS.Process, 'on' | 'off'>;
  output?: Pick<Console, 'warn' | 'error'>;
}

let active: ObservabilityRuntime | undefined;

const levelRank: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
  fatal: 4,
};

function hookConsole(
  output: Pick<Console, 'warn' | 'error'>,
  logger: JsonlLogger,
  redactor: Redactor,
) {
  const { warn, error } = output;
  let writing = false;
  const record = (level: 'warn' | 'error', values: unknown[]) => {
    if (writing) return;
    writing = true;
    try {
      const failure = values.find((value) => value instanceof Error);
      const message = formatWithOptions(
        { depth: 2, breakLength: Infinity, maxStringLength: 1024, maxArrayLength: 16 },
        ...values
          .filter((value) => value !== failure)
          .map((value) =>
            typeof value === 'object' && value !== null ? redactor.value(value) : value,
          ),
      );
      logger.write(level, 'console', level, {
        ...(message && { message }),
        ...(failure !== undefined && { error: failure }),
      });
    } finally {
      writing = false;
    }
  };
  output.warn = (...values: unknown[]) => {
    warn.apply(output, values);
    record('warn', values);
  };
  output.error = (...values: unknown[]) => {
    error.apply(output, values);
    record('error', values);
  };
  return () => {
    output.warn = warn;
    output.error = error;
  };
}

function hookProcessGuards(target: Pick<NodeJS.Process, 'on' | 'off'>, logger: JsonlLogger) {
  const onException = (error: unknown, origin: string) => {
    logger.write(
      'fatal',
      'crash',
      origin === 'unhandledRejection' ? 'unhandled-rejection' : 'uncaught-exception',
      { error },
    );
  };
  target.on('uncaughtExceptionMonitor', onException);
  return () => {
    target.off('uncaughtExceptionMonitor', onException);
  };
}

export function startObservability(options: StartObservabilityOptions): ObservabilityRuntime {
  active?.stop();
  const env = options.env ?? process.env;
  const channel = resolveLogChannel(options.isPackaged, env);
  const level = resolveLogLevel(channel, env);
  const capturePayloads = resolveCapturePayloads(channel, env);
  const directory = resolveLogDirectory(options.home, channel);
  const mirrorStdout = env.DELA_LOG_STDOUT === '1' || env.DELA_LOG_STDOUT === 'true';
  const redactor = new Redactor({ home: options.home });
  const logger = new JsonlLogger({
    directory,
    channel,
    level,
    limits: options.limits,
    redactor,
    mirrorStdout,
  });
  logger.sweep();
  const previousRun = logger.markStart(options.version);
  const restoreConsole = options.captureConsole
    ? hookConsole(
        options.output ?? console,
        logger,
        new Redactor({ home: options.home, limits: { depth: 3, items: 16, keys: 32, text: 1024 } }),
      )
    : () => {};
  const removeGuards = options.installProcessGuards
    ? hookProcessGuards(options.target ?? process, logger)
    : () => {};
  logger.write('info', 'app', 'start', {
    data: {
      channel,
      level,
      version: options.version,
      capturePayloads,
      ...options.versions,
    },
  });
  const runtime: ObservabilityRuntime = {
    logger,
    channel,
    level,
    directory,
    capturePayloads,
    previousRun,
    stop() {
      if (active !== runtime) return;
      active = undefined;
      logger.write('info', 'app', 'stop');
      removeGuards();
      restoreConsole();
      logger.close();
    },
  };
  active = runtime;
  return runtime;
}

export function stopObservability(): void {
  active?.stop();
}

export function logEvent(level: LogLevel, area: string, event: string, fields?: LogFields): void {
  if (!active || levelRank[level] < levelRank[active.level]) return;
  active.logger.write(level, area, event, fields);
}

export function createLogger(area: string) {
  return {
    debug: (event: string, fields?: LogFields) => logEvent('debug', area, event, fields),
    info: (event: string, fields?: LogFields) => logEvent('info', area, event, fields),
    warn: (event: string, fields?: LogFields) => logEvent('warn', area, event, fields),
    error: (event: string, fields?: LogFields) => logEvent('error', area, event, fields),
    fatal: (event: string, fields?: LogFields) => logEvent('fatal', area, event, fields),
  };
}

export const isDebugEnabled = (): boolean => Boolean(active && active.level === 'debug');

export const shouldCapturePayloads = (): boolean => Boolean(active?.capturePayloads);

export const currentLogChannel = (): LogChannel => active?.channel ?? 'dev';

export const currentLogLevel = (): LogLevel => active?.level ?? 'debug';

export function logDirectory(): string {
  if (active) return active.directory;
  return resolveLogDirectory(hostPorts().paths.home(), currentLogChannel());
}

const payloadRedactor = new Redactor({ limits: { depth: 4, items: 20, keys: 32, text: 512 } });

/** 仅在 dev 且显式开启 DELA_LOG_PAYLOADS 时生成脱敏摘要，避免日志落入用户正文。 */
export function previewPayload(value: unknown, limit = 512): string | undefined {
  if (!active?.capturePayloads || value === undefined) return undefined;
  const raw = typeof value === 'string' ? value : safeStringify(value);
  return payloadRedactor.text(raw, limit);
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return '[unserializable]';
  }
}
