import { lazy, Suspense, type ReactNode } from 'react';
import {
  Bot,
  CodeXml,
  FilePlus,
  FileSearch,
  FileText,
  FolderOpen,
  Globe,
  PenLine,
  Search,
  SquareTerminal,
  TextSearch,
  Wrench,
} from 'lucide-react';
import type { AgentToolResult } from '../../../core/protocol/agent';
import { DiffStat } from '../../../ui/agent/diff-stat';
import { PlainLines } from '../../../ui/agent/plain-lines';
import { SourceList } from '../../../ui/agent/source-list';
import type { ToolStepStatus } from '../../../ui/agent/tool-step';
import { ToolCard } from '../../../ui/agent/tool-card';
import { openLightbox } from '../../../ui/lightbox';
import { agentClient } from './client';
import type { Navigate } from '../../../app/module';
import { useSessions } from './sessions';
import { formatDuration } from './format-duration';
import {
  bashExitCode,
  editStat,
  lineCount,
  listingCount,
  parseBrowserRead,
  parseReadOutput,
  parseWebSearch,
  prettyJson,
} from './tool-output';

const EditDiffCard = lazy(() =>
  import('./review/pierre-diff').then((module) => ({ default: module.EditDiffCard })),
);
const CodeFileCard = lazy(() =>
  import('./review/pierre-diff').then((module) => ({ default: module.CodeFileCard })),
);

// 工具在回复轨迹里的呈现：一张表定义每种工具的图标、动词、对象、折叠行结果与展开视图。
// 输出形状见 core/protocol/agent 的 AgentToolOutput（text + image + 工具 details）。

type ToolTarget = { text: string; title?: string; key?: string };

type ToolEntry = {
  icon: ReactNode;
  doing: string;
  done: string;
  noun: string;
  mono?: boolean;
  /** 失败原因不在展开视图里（视图显示的是输入），需要在视图外补一行。 */
  reasonOutside?: boolean;
  /** key 是 input 中已作为对象显示的字段，通用视图不再重复。 */
  target: (result: AgentToolResult) => ToolTarget;
  /** 进行中与完成后折叠行尾的结果，失败与中断由 toolStepContent 统一处理。 */
  meta: (result: AgentToolResult, status: ToolStepStatus) => ReactNode;
  failure?: (result: AgentToolResult) => string | undefined;
  /** 没有可展示的内容时返回 null，该步骤就不可展开。 */
  body: (result: AgentToolResult, failed: boolean) => ReactNode;
};

function inputOf(result: AgentToolResult): Record<string, unknown> {
  return result.input && typeof result.input === 'object'
    ? (result.input as Record<string, unknown>)
    : {};
}

function inputText(result: AgentToolResult, key: string) {
  const value = inputOf(result)[key];
  return typeof value === 'string' ? value : '';
}

function outputText(result: AgentToolResult): string {
  return result.output?.text ?? '';
}

function basename(path: string) {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

function readOffset(result: AgentToolResult) {
  const offset = inputOf(result).offset;
  return typeof offset === 'number' && offset > 1 ? offset : 1;
}

function Caption({ children }: { children: ReactNode }) {
  return <p className="text-xs text-ink-3">{children}</p>;
}

function Body({ children }: { children: ReactNode }) {
  return <div className="min-w-0 space-y-1.5">{children}</div>;
}

export function BashView({
  command,
  output,
  failed,
}: {
  command: string;
  output: string;
  failed: boolean;
}) {
  const lines = [
    ...(command ? [`$ ${command.split('\n')[0]!}`, ...command.split('\n').slice(1)] : []),
    ...(command && output ? [''] : []),
    ...(output ? output.split('\n') : []),
  ];
  return (
    <Body>
      <ToolCard
        bodyClassName="max-h-64 overflow-y-auto"
        copyText={`${command}${command && output ? '\n\n' : ''}${output}`}
        failed={failed}
        icon={<SquareTerminal aria-hidden className="size-3.5 shrink-0 text-ink-3" />}
        title={output ? `输出 · ${lineCount(output)} 行` : '命令'}
      >
        <PlainLines lines={lines} />
      </ToolCard>
    </Body>
  );
}

function ReadView({
  content,
  path,
  startLine,
  failed,
}: {
  content: string;
  path: string;
  startLine?: number;
  failed: boolean;
}) {
  return (
    <Suspense fallback={null}>
      <Body>
        <CodeFileCard content={content} failed={failed} path={path} startLine={startLine} />
      </Body>
    </Suspense>
  );
}

function TextView({ text, title, failed }: { text: string; title: string; failed: boolean }) {
  return (
    <Body>
      <ToolCard
        bodyClassName="max-h-80 overflow-y-auto"
        copyText={text}
        failed={failed}
        icon={<CodeXml aria-hidden className="size-3.5 shrink-0 text-ink-3" />}
        title={title}
      >
        <PlainLines lines={text.split('\n')} />
      </ToolCard>
    </Body>
  );
}

function ImageView({ result }: { result: AgentToolResult }) {
  const image = result.output!.image!;
  const path = inputText(result, 'path');
  const src = `data:${image.mimeType};base64,${image.data}`;
  return (
    <button
      type="button"
      title={path || undefined}
      aria-label={path ? `查看图片 · ${path}` : '查看图片'}
      className="block max-w-full cursor-zoom-in rounded-card"
      onClick={() => openLightbox(src, path)}
    >
      <img
        alt={path}
        className="max-h-80 max-w-full rounded-card border border-line bg-surface object-contain"
        src={src}
      />
    </button>
  );
}

function WriteView({ result, failed }: { result: AgentToolResult; failed: boolean }) {
  const content = inputText(result, 'content');
  return (
    <Suspense fallback={null}>
      <Body>
        {content ? (
          <CodeFileCard content={content} failed={failed} path={inputText(result, 'path')} />
        ) : (
          <Caption>（空文件）</Caption>
        )}
      </Body>
    </Suspense>
  );
}

type EditInput = { oldText?: string; newText?: string };

function editsOf(result: AgentToolResult) {
  const edits = inputOf(result).edits;
  return (Array.isArray(edits) ? (edits as EditInput[]) : []).filter(
    (edit) => edit.oldText !== undefined && edit.newText !== undefined,
  );
}

function EditView({ result, failed }: { result: AgentToolResult; failed: boolean }) {
  return (
    <Suspense fallback={null}>
      <Body>
        {editsOf(result).map((edit, index) => (
          <EditDiffCard
            failed={failed}
            key={index}
            newText={edit.newText!}
            oldText={edit.oldText!}
            path={inputText(result, 'path')}
          />
        ))}
      </Body>
    </Suspense>
  );
}

/** 子会话不在任何会话列表里：先取快照得到项目归属，再按会话打开标签。 */
export async function openSubagent(taskId: string, navigate: Navigate) {
  const chat = await agentClient['open-session']({ sessionId: taskId });
  useSessions.getState().putChat(taskId, chat);
  navigate({ page: 'chat', projectId: chat.projectId, sessionId: taskId });
}

function GenericView({ args, text, failed }: { args: string; text: string; failed: boolean }) {
  return (
    <Body>
      {args && (
        <p className="line-clamp-2 font-mono text-xs leading-5 break-words text-ink-3" title={args}>
          {args}
        </p>
      )}
      {text && (
        <ToolCard
          bodyClassName="max-h-64 overflow-y-auto"
          copyText={text}
          failed={failed}
          icon={<CodeXml aria-hidden className="size-3.5 shrink-0 text-ink-3" />}
          title="结果"
        >
          <PlainLines lines={(prettyJson(text) ?? text).split('\n')} />
        </ToolCard>
      )}
    </Body>
  );
}

function genericBody(result: AgentToolResult, failed: boolean) {
  const shownKey = toolEntry(result.name).target(result).key;
  const args = Object.entries(inputOf(result))
    .filter(
      ([key, value]) => key !== shownKey && value !== undefined && value !== null && value !== '',
    )
    .map(([key, value]) => `${key} ${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join(' · ');
  const text = outputText(result);
  return args || text ? <GenericView args={args} failed={failed} text={text} /> : null;
}

const pathTarget = (result: AgentToolResult): ToolTarget => {
  const path = inputText(result, 'path');
  return { text: basename(path) || (result.name === 'ls' ? '.' : ''), title: path, key: 'path' };
};

const patternTarget = (result: AgentToolResult): ToolTarget => {
  const pattern = inputText(result, 'pattern');
  return { text: pattern, title: pattern, key: 'pattern' };
};

const listingMeta = (unit: string, empty: string) => (result: AgentToolResult) => {
  const text = result.output?.text;
  if (text === undefined) return undefined;
  const count = listingCount(text);
  return count ? `${count} ${unit}` : empty;
};

const listingBody =
  (title: (result: AgentToolResult) => string) => (result: AgentToolResult, failed: boolean) => {
    const text = outputText(result);
    return text ? <TextView failed={failed} text={text} title={title(result)} /> : null;
  };

const action = (icon: ReactNode, done: string, target: ToolEntry['target']): ToolEntry => ({
  icon,
  doing: `正在${done}`,
  done,
  noun: '次',
  target,
  meta: () => undefined,
  body: () => null,
});

const taskTarget = (result: AgentToolResult) => ({ text: inputText(result, 'taskId') });

const toolEntries: Record<string, ToolEntry> = {
  run_code: {
    ...action(<CodeXml />, '运行代码', () => ({ text: '' })),
    doing: '正在准备工具调用',
    body: (result) => (result.output?.image ? <ImageView result={result} /> : null),
  },
  tool_search: action(<Search />, '查找工具', (result) => ({
    text: inputText(result, 'query') || inputText(result, 'server'),
  })),
  read_skills: action(<FileText />, '读取技能', (result) => {
    const names = inputOf(result).names;
    return { text: Array.isArray(names) ? names.join('、') : '' };
  }),
  read_document: action(<FileText />, '读取文档', (result) =>
    inputText(result, 'path') ? pathTarget(result) : { text: inputText(result, 'ref') },
  ),
  task_query: action(<Bot />, '查询任务', taskTarget),
  task_output: action(<Bot />, '查看任务输出', taskTarget),
  task_stop: action(<Bot />, '停止任务', taskTarget),
  read: {
    icon: <FileText />,
    doing: '正在读取',
    done: '读取',
    noun: '个文件',
    target: pathTarget,
    meta: (result) => {
      const text = result.output?.text;
      if (text === undefined || result.output?.image) return undefined;
      const { shown, range } = parseReadOutput(text, readOffset(result));
      return range ? `第 ${range.from}–${range.to} 行 / 共 ${range.total} 行` : `${shown} 行`;
    },
    body: (result, failed) => {
      if (result.output?.image) return <ImageView result={result} />;
      const text = outputText(result);
      if (!text) {
        const path = inputText(result, 'path');
        return path !== basename(path) ? <Caption>{path}</Caption> : null;
      }
      const offset = readOffset(result);
      return (
        <ReadView
          content={parseReadOutput(text, offset).body}
          failed={failed}
          path={inputText(result, 'path')}
          startLine={offset > 1 && !failed ? offset : undefined}
        />
      );
    },
  },
  write: {
    icon: <FilePlus />,
    doing: '正在写入',
    done: '写入',
    noun: '个文件',
    reasonOutside: true,
    target: pathTarget,
    meta: (result) => {
      const lines = lineCount(inputText(result, 'content'));
      return lines ? `${lines} 行` : undefined;
    },
    body: (result, failed) =>
      typeof inputOf(result).content === 'string' ? (
        <WriteView failed={failed} result={result} />
      ) : null,
  },
  edit: {
    icon: <PenLine />,
    doing: '正在编辑',
    done: '编辑',
    noun: '个文件',
    reasonOutside: true,
    target: pathTarget,
    meta: (result) => {
      const counts = editStat(result);
      return counts ? <DiffStat counts={counts} hideZero /> : undefined;
    },
    body: (result, failed) =>
      editsOf(result).length ? <EditView failed={failed} result={result} /> : null,
  },
  bash: {
    icon: <SquareTerminal />,
    doing: '正在运行',
    done: '运行',
    noun: '条命令',
    mono: true,
    target: (result) => {
      const command = inputText(result, 'command');
      return { text: command.split('\n')[0]!, title: command, key: 'command' };
    },
    meta: ({ startedAt, finishedAt }) =>
      startedAt !== undefined && finishedAt !== undefined && finishedAt - startedAt >= 2000
        ? formatDuration(finishedAt - startedAt)
        : undefined,
    failure: (result) => {
      const code = bashExitCode(outputText(result));
      return code === undefined ? undefined : `退出码 ${code}`;
    },
    body: (result, failed) =>
      inputText(result, 'command') || outputText(result) ? (
        <BashView
          command={inputText(result, 'command')}
          failed={failed}
          output={outputText(result)}
        />
      ) : null,
  },
  grep: {
    icon: <TextSearch />,
    doing: '正在搜索',
    done: '搜索',
    noun: '次',
    mono: true,
    target: patternTarget,
    meta: listingMeta('条匹配', '无匹配'),
    body: listingBody((result) => inputText(result, 'pattern')),
  },
  find: {
    icon: <FileSearch />,
    doing: '正在查找',
    done: '查找',
    noun: '次',
    mono: true,
    target: patternTarget,
    meta: listingMeta('个文件', '无结果'),
    body: listingBody((result) => inputText(result, 'pattern')),
  },
  ls: {
    icon: <FolderOpen />,
    doing: '正在查看',
    done: '查看',
    noun: '个目录',
    target: pathTarget,
    meta: listingMeta('项', '空目录'),
    body: listingBody((result) => inputText(result, 'path') || '.'),
  },
  web_search: {
    icon: <Search />,
    doing: '正在搜索网页',
    done: '搜索网页',
    noun: '次',
    target: (result) => {
      const query = inputText(result, 'query');
      return { text: query ? `「${query}」` : '', title: query, key: 'query' };
    },
    meta: () => undefined,
    body: (result, failed) => (failed ? genericBody(result, failed) : null),
  },
  browser_read: {
    icon: <Globe />,
    doing: '正在读取内置浏览器',
    done: '读取内置浏览器',
    noun: '次',
    target: (result) => {
      if (!inputText(result, 'tab')) return { text: '已打开的标签' };
      const details = result.output?.details as { title?: string; url?: string } | undefined;
      const kind = inputText(result, 'element')
        ? '网页元素'
        : inputOf(result).viewport
          ? '当前屏幕'
          : '网页';
      return {
        text: details?.title ? `${kind} · ${details.title}` : kind,
        title: details?.url,
        key: 'tab',
      };
    },
    meta: () => undefined,
    body: genericBody,
  },
  web_fetch: {
    icon: <Globe />,
    doing: '正在读取网页',
    done: '读取网页',
    noun: '个',
    target: (result) => {
      const url = inputText(result, 'url');
      return { text: url.replace(/^https?:\/\//i, ''), title: url, key: 'url' };
    },
    meta: () => undefined,
    body: (result, failed) => (failed ? genericBody(result, failed) : null),
  },
  // 状态与展开内容由 task-step.tsx 呈现，这里只给名称与对象；运行中由颜色与动画表示，名称不变。
  task_append: {
    icon: <Bot />,
    doing: '补充指令',
    done: '补充指令',
    noun: '条指令',
    target: (result) => ({
      text: inputText(result, 'content'),
      title: inputText(result, 'content'),
      key: 'content',
    }),
    meta: () => undefined,
    body: () => null,
  },
  task: {
    icon: <Bot />,
    doing: '子 Agent',
    done: '子 Agent',
    noun: '个任务',
    target: (result) => ({
      text: inputText(result, 'description'),
      title: inputText(result, 'prompt'),
      key: 'description',
    }),
    meta: () => undefined,
    body: () => null,
  },
};

export function toolEntry(name: string): ToolEntry {
  if (!name) return toolEntries.run_code!;
  const label = name.startsWith('mcp__') ? name.slice(5).split('__').join(' · ') : name;
  return (
    toolEntries[name] ?? {
      icon: <Wrench />,
      doing: `正在调用 ${label}`,
      done: `调用 ${label}`,
      noun: '次',
      target: (result) => {
        const key = ['query', 'url', 'path', 'name'].find((field) => inputText(result, field));
        const text = key ? inputText(result, key) : '';
        return { text, title: text, key };
      },
      meta: () => undefined,
      body: (result, failed) => (result.output ? genericBody(result, failed) : null),
    }
  );
}

export function toolStepContent(entry: ToolEntry, result: AgentToolResult, status: ToolStepStatus) {
  if (result.name === 'browser_read' && status === 'done') {
    const data = parseBrowserRead(outputText(result));
    if (data && 'tabs' in data) {
      const text = data.tabs
        .map((tab) => `${tab.title}${tab.visible ? ' · 显示中' : ''}\n${tab.url}`)
        .join('\n\n');
      return {
        meta: `${data.tabs.length} 个标签`,
        body: text ? <TextView title="已打开的网页" text={text} failed={false} /> : null,
      };
    }
    if (data)
      return {
        meta: new Date(data.readAt).toLocaleTimeString(),
        body: <TextView title={data.url} text={data.text || '没有可读取的文字'} failed={false} />,
      };
  }
  if (result.name === 'web_search' && status === 'done' && result.output) {
    const items = parseWebSearch(outputText(result))?.results;
    if (!items) return { meta: '无法解析结果', body: null };
    if (!items.length) return { meta: '无结果', body: null };
    return {
      meta: undefined,
      variant: 'prominent' as const,
      body: <SourceList items={items} />,
    };
  }
  const meta =
    status === 'interrupted'
      ? '未完成'
      : status === 'error'
        ? (entry.failure?.(result) ?? '失败')
        : entry.meta(result, status);
  const failed = Boolean(result.output?.isError);
  const body = entry.body(result, failed);
  if (!failed || (!entry.reasonOutside && outputText(result))) return { meta, body };
  return {
    meta,
    body: (
      <>
        <p className="mb-1.5 break-words whitespace-pre-wrap text-xs leading-5 text-ink-3">
          {outputText(result) || '工具没有返回原因'}
        </p>
        {body}
      </>
    ),
  };
}
