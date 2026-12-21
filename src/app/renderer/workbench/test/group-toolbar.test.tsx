// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GroupNode } from '../../../../modules/workspace/contract';

const handlers = vi.hoisted(() => {
  const creates: Array<{ projectId: string | null }> = [];
  window.dela = {
    bridge: {
      invoke: async (channel: string, input: never) => {
        if (channel === 'agent:create-session') {
          creates.push(input as { projectId: string | null });
          return {
            sessionId: 'new',
            projectId: null,
            cwd: null,
            configured: true,
            providerId: null,
            providerName: null,
            model: 'test',
            modelUnavailable: false,
            effortLevels: [],
            effort: null,
            messages: [],
          };
        }
        if (channel === 'agent:list-sessions') return [];
        return undefined;
      },
      subscribe: () => () => {},
    },
  } as unknown as NonNullable<typeof window.dela>;
  return { creates };
});
import { useSessions } from '../../../../modules/chat/view';
import { useNavigationStore } from '../../navigation/view';
import { DesktopGroupMenu } from '../GroupToolbar';
import { Workbench } from '@dela-agent/workbench';
import { walkGroups } from '@dela-agent/workbench/layout-schema';
import { useWorkbenchLayout } from '../layout-store';

const projectId = '00000000-0000-4000-8000-000000000001';
const target: GroupNode = { type: 'group', id: 'secondary', tabs: [], active: null };

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  handlers.creates.length = 0;
  useSessions.setState({ chats: {}, lists: {} });
  useNavigationStore.setState({ view: 'workbench', projectId, generalChat: null });
  useWorkbenchLayout.setState({
    projectId,
    root: {
      type: 'split',
      orientation: 'vertical',
      ratio: 0.5,
      children: [{ type: 'group', id: 'primary', tabs: [], active: null }, target],
    },
    focus: 'primary',
    recentGroups: [],
    ready: true,
    pendingReveal: null,
    persistTimer: null,
    pendingSaves: [],
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <Workbench
        layout={useWorkbenchLayout}
        titleOf={String}
        iconOf={() => () => null}
        renderTab={() => null}
        empty={() => null}
        groupMenu={(group) => <DesktopGroupMenu group={group} />}
      />,
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.runAllTimers();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const groups = () => walkGroups(useWorkbenchLayout.getState().root);
const group = (id: string) => groups().find((node) => node.id === id)!;
const menuItem = (label: string) =>
  [...document.body.querySelectorAll('[role="menuitem"]')].find((item) =>
    item.textContent?.includes(label),
  );
const openMenu = async () => {
  const trigger = container.querySelectorAll('button[aria-label="组操作"]')[1]!;
  await act(async () => trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
  await act(async () => {});
};

it('新增会话落在打开菜单的标签组，而不是当前焦点组', async () => {
  await openMenu();
  await act(async () =>
    menuItem('新增会话')!.dispatchEvent(new MouseEvent('click', { bubbles: true })),
  );
  await act(async () => {});
  expect(handlers.creates).toEqual([{ projectId }]);
  expect(group('secondary').tabs).toEqual(['chat:new']);
  expect(group('secondary').active).toBe('chat:new');
  expect(group('primary').tabs).toEqual([]);
});

it('新增终端在所在标签组开一个独立的终端标签', async () => {
  await openMenu();
  await act(async () =>
    menuItem('新增终端')!.dispatchEvent(new MouseEvent('click', { bubbles: true })),
  );
  await act(async () => {});
  expect(group('secondary').tabs).toHaveLength(1);
  expect(group('secondary').tabs[0]).toMatch(new RegExp(`^terminal:${projectId}:[0-9a-f-]{36}$`));
  expect(group('primary').tabs).toEqual([]);
});

it('通用工作台没有关联项目时禁用新增终端', async () => {
  await act(async () => useWorkbenchLayout.setState({ projectId: null }));
  await openMenu();
  const item = menuItem('新增终端')!;
  expect(item.getAttribute('aria-disabled')).toBe('true');
  await act(async () => item.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await act(async () => {});
  expect(group('secondary').tabs).toEqual([]);
});
