import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { onTerminalEvent, terminalClient } from './client';
import { readTerminalOutput, useTerminalStore } from './store';
import { parseTerminalTabId } from '../contract';
import { Button } from '../../../ui/button';
import { ErrorText } from '../../../ui/error-text';
import { cn } from '../../../ui/lib/cn';
import { errorMessage } from '../../../core/protocol/contract';
import '@xterm/xterm/css/xterm.css';

// xterm 的配色解析器不支持 oklch；借浏览器画布转换现有主题 token。
function terminalColor(value: string): string {
  const context = document.createElement('canvas').getContext('2d')!;
  context.fillStyle = value;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

// 选区底色在前景色上叠透明度；terminalColor 只输出 rgb，透明色直接拼 rgba 字符串。
function withAlpha(color: string, alpha: number): string {
  return color.replace('rgb(', 'rgba(').replace(')', `, ${alpha})`);
}

export function TerminalTab({ tabId }: { tabId: string }) {
  const desktop = Boolean(window.dela);
  const target = parseTerminalTabId(tabId);
  const projectId = target?.projectId ?? '';
  const terminalId = target?.terminalId ?? '';
  const exited = useTerminalStore((state) => state.sessions[terminalId]?.exitCode ?? null);
  const buffered = useTerminalStore((state) => Boolean(state.ready[terminalId]));
  const [reported, setReported] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const screen = useRef<Terminal | null>(null);

  // 标签首次挂载时接回已有 PTY；重启后同一标签按 id 重新拉起一个终端。
  const opened = useQuery({
    queryKey: ['terminal', 'open', terminalId],
    queryFn: async () => {
      if (useTerminalStore.getState().ready[terminalId]) return null;
      const items = await useTerminalStore.getState().load(projectId);
      if (!items.some((item) => item.id === terminalId)) {
        await useTerminalStore.getState().create(projectId, terminalId);
      }
      return null;
    },
    enabled: desktop && Boolean(target),
    gcTime: 0,
    staleTime: Infinity,
  });
  const busy = desktop && opened.isPending;
  const error = target
    ? desktop
      ? (reported ?? (opened.error ? errorMessage(opened.error) : null))
      : '内置终端仅在桌面应用中可用'
    : '终端标签格式无效';

  const restart = async () => {
    if (restarting || !projectId || !terminalId) return;
    setRestarting(true);
    setReported(null);
    try {
      await useTerminalStore.getState().close(terminalId);
      await useTerminalStore.getState().create(projectId, terminalId);
    } catch (cause) {
      setReported(errorMessage(cause));
    }
    setRestarting(false);
  };
  const copy = async () => {
    const text = screen.current?.getSelection();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch (cause) {
      setReported(errorMessage(cause));
    }
  };
  const paste = async () => {
    const current = screen.current;
    if (!current || current.options.disableStdin) return;
    try {
      const text = await navigator.clipboard.readText();
      if (screen.current !== current) return;
      current.paste(text);
      current.focus();
    } catch (cause) {
      setReported(errorMessage(cause));
    }
  };

  useEffect(() => {
    const element = host.current;
    const session = readTerminalOutput(terminalId);
    if (!element || !terminalId || !session) return;
    const style = getComputedStyle(element);
    const foreground = terminalColor(style.color);
    const terminal = new Terminal({
      fontFamily: style.fontFamily,
      fontSize: parseFloat(style.fontSize),
      theme: {
        background: terminalColor(style.backgroundColor),
        foreground,
        cursor: foreground,
        selectionBackground: withAlpha(foreground, 0.28),
        selectionInactiveBackground: withAlpha(foreground, 0.16),
      },
      // ANSI 默认色板按暗色背景设计；与 VS Code 一致按 WCAG AA 自动调整对比度。
      minimumContrastRatio: 4.5,
      disableStdin: (useTerminalStore.getState().sessions[terminalId]?.exitCode ?? null) !== null,
      altClickMovesCursor: true,
      cursorStyle: 'bar',
      cursorBlink: true,
      allowProposedApi: false,
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(element);
    // 回放旧输出时不能把旧设备查询的响应再次送给仍在运行的 Shell。
    let replaying = true;
    terminal.write(session.buffer, () => {
      replaying = false;
    });
    screen.current = terminal;
    terminal.attachCustomKeyEventHandler((event) => {
      const clipboardModifier =
        window.dela?.platform === 'darwin'
          ? event.metaKey && !event.ctrlKey && !event.shiftKey
          : event.ctrlKey && !event.metaKey && event.shiftKey;
      if (event.type === 'keydown' && clipboardModifier && !event.altKey) {
        if (event.code === 'KeyC' || event.code === 'KeyV') {
          event.preventDefault();
          if (event.code === 'KeyC') void copy();
          else void paste();
          return false;
        }
      }
      return true;
    });
    const reportError = (cause: unknown) => setReported(errorMessage(cause));
    let lastCols = 0;
    let lastRows = 0;
    let resizeFrame = 0;
    const resize = () => {
      if (!element.clientWidth || !element.clientHeight) return;
      fit.fit();
      if (terminal.cols === lastCols && terminal.rows === lastRows) return;
      lastCols = terminal.cols;
      lastRows = terminal.rows;
      void terminalClient
        .resize({ id: terminalId, cols: terminal.cols, rows: terminal.rows })
        .catch(reportError);
    };
    const scheduleResize = () => {
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(resize);
    };
    const input = terminal.onData((data) => {
      if (replaying) return;
      void terminalClient.write({ id: terminalId, data }).catch(reportError);
    });
    let lastSequence = session.sequence;
    let pendingAck = 0;
    let ackScheduled = false;
    const flushAck = () => {
      ackScheduled = false;
      if (!pendingAck) return;
      const bytes = pendingAck;
      pendingAck = 0;
      void terminalClient.ack({ id: terminalId, bytes }).catch(() => {});
    };
    const stopEvents = onTerminalEvent('event', (event) => {
      if (event.id !== terminalId || event.sequence <= lastSequence) return;
      lastSequence = event.sequence;
      if (event.type === 'data') {
        const bytes = event.data.length;
        terminal.write(event.data, () => {
          pendingAck += bytes;
          if (pendingAck >= 16_384) flushAck();
          else if (!ackScheduled) {
            ackScheduled = true;
            queueMicrotask(flushAck);
          }
        });
      } else terminal.options.disableStdin = true;
    });
    const observer = new ResizeObserver(scheduleResize);
    observer.observe(element);
    const themeObserver = new MutationObserver(() => {
      const style = getComputedStyle(element);
      const foreground = terminalColor(style.color);
      terminal.options.theme = {
        background: terminalColor(style.backgroundColor),
        foreground,
        cursor: foreground,
        selectionBackground: withAlpha(foreground, 0.28),
        selectionInactiveBackground: withAlpha(foreground, 0.16),
      };
      terminal.options.fontSize = parseFloat(style.fontSize);
      terminal.options.fontFamily = style.fontFamily;
      scheduleResize();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style'],
    });
    resize();
    terminal.focus();
    return () => {
      cancelAnimationFrame(resizeFrame);
      stopEvents();
      observer.disconnect();
      themeObserver.disconnect();
      input.dispose();
      screen.current = null;
      terminal.dispose();
    };
  }, [terminalId, buffered]);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-surface">
      {error && (
        <ErrorText size="sm" className="shrink-0 px-3 py-2">
          {error}
        </ErrorText>
      )}
      {exited !== null && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line bg-inset px-3 py-1.5 text-xs text-ink-3">
          <span>进程已结束，退出码 {exited}。</span>
          <Button disabled={restarting} onClick={() => void restart()} size="xs" variant="outline">
            {restarting ? '启动中…' : '重新启动'}
          </Button>
        </div>
      )}
      {!buffered && (
        <div className="flex flex-1 items-center justify-center text-sm text-ink-3">
          {busy ? '正在打开终端…' : '等待终端输出…'}
        </div>
      )}
      <div
        ref={host}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (screen.current?.hasSelection()) void copy();
          else void paste();
        }}
        className={cn(
          'min-h-0 flex-1 overflow-hidden bg-surface p-2 pb-4 font-mono text-sm text-ink',
          !buffered && 'hidden',
        )}
      />
    </div>
  );
}
