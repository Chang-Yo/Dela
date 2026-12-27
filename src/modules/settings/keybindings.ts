// 主进程与界面共用动作目录、默认键位和规范化规则。
// Mod 在 Windows 为 Ctrl、macOS 为 ⌘。命名键沿用 KeyboardEvent.key，空格=Space，+ 记作 =。

export type ShortcutActionId =
  | 'global-search'
  | 'open-settings'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset'
  | 'toggle-word-wrap'
  | 'toggle-document-mode'
  | 'focus-browser-address'
  | 'find-in-document'
  | 'replace-in-document'
  | 'split-right'
  | 'close-tab'
  | 'next-tab'
  | 'previous-tab'
  | 'focus-group'
  | 'open-shortcuts';

export type ShortcutScope = 'global' | 'workbench' | 'document' | 'browser';

export interface ShortcutAction {
  id: ShortcutActionId;
  scope: ShortcutScope;
  group: string;
  label: string;
  defaultKeys: string | null;
  /** 键位族：`digit` 只固定修饰键，末位接受 1…9。 */
  family?: 'digit';
}

export const shortcutActions: readonly ShortcutAction[] = [
  { id: 'global-search', scope: 'global', group: '文件', label: '全局搜索', defaultKeys: 'Mod+K' },
  { id: 'open-settings', scope: 'global', group: '导航', label: '设置', defaultKeys: 'Mod+,' },
  { id: 'zoom-in', scope: 'global', group: '视图', label: '放大', defaultKeys: 'Mod+=' },
  { id: 'zoom-out', scope: 'global', group: '视图', label: '缩小', defaultKeys: 'Mod+-' },
  { id: 'zoom-reset', scope: 'global', group: '视图', label: '重置缩放', defaultKeys: 'Mod+0' },
  {
    id: 'toggle-word-wrap',
    scope: 'global',
    group: '视图',
    label: '自动换行',
    defaultKeys: 'Alt+Z',
  },
  {
    id: 'toggle-document-mode',
    scope: 'document',
    group: '工作台',
    label: '切换文本编辑与预览',
    defaultKeys: 'Mod+E',
  },
  {
    id: 'focus-browser-address',
    scope: 'browser',
    group: '工作台',
    label: '聚焦浏览器地址栏',
    defaultKeys: 'Mod+L',
  },
  {
    id: 'find-in-document',
    scope: 'document',
    group: '工作台',
    label: '在文档或网页中查找',
    defaultKeys: 'Mod+F',
  },
  {
    id: 'replace-in-document',
    scope: 'document',
    group: '工作台',
    label: '在文档中替换',
    defaultKeys: globalThis.navigator?.platform.startsWith('Mac') ? 'Mod+Alt+F' : 'Mod+H',
  },
  {
    id: 'split-right',
    scope: 'workbench',
    group: '工作台',
    label: '向右分屏',
    defaultKeys: 'Mod+\\',
  },
  {
    id: 'close-tab',
    scope: 'workbench',
    group: '工作台',
    label: '关闭当前标签',
    defaultKeys: 'Mod+W',
  },
  {
    id: 'next-tab',
    scope: 'workbench',
    group: '工作台',
    label: '下一个标签',
    defaultKeys: 'Mod+PageDown',
  },
  {
    id: 'previous-tab',
    scope: 'workbench',
    group: '工作台',
    label: '上一个标签',
    defaultKeys: 'Mod+PageUp',
  },
  {
    id: 'focus-group',
    scope: 'workbench',
    group: '工作台',
    label: '聚焦工作组',
    defaultKeys: 'Alt+1',
    family: 'digit',
  },
  {
    id: 'open-shortcuts',
    scope: 'global',
    group: '帮助',
    label: '快捷键一览',
    // Mod+/ 被 CodeMirror 的注释切换占用，所以用 F1。
    defaultKeys: 'F1',
  },
];

export type KeybindingOverrides = Partial<Record<ShortcutActionId, string | null>>;

export type KeybindingMap = Record<ShortcutActionId, string | null>;

export interface KeyEventLike {
  key: string;
  /** 物理键位；digit 族在 macOS 上按 Alt+数字会产生别的字符，故优先取它。 */
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
}

const actionById = new Map(shortcutActions.map((action) => [action.id, action]));

export function isShortcutActionId(value: string): value is ShortcutActionId {
  return actionById.has(value as ShortcutActionId);
}

export function defaultKeybindings(): KeybindingMap {
  const map = {} as KeybindingMap;
  for (const action of shortcutActions) map[action.id] = action.defaultKeys;
  return map;
}

export function mergeKeybindings(overrides: KeybindingOverrides): KeybindingMap {
  const map = defaultKeybindings();
  for (const [id, keys] of Object.entries(overrides)) {
    if (isShortcutActionId(id)) map[id] = keys ?? null;
  }
  return map;
}

const namedKeys = new Set([
  'PageUp',
  'PageDown',
  'Home',
  'End',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Escape',
  'Enter',
  'Tab',
  'Backspace',
  'Delete',
  'Insert',
]);

function normalizeKey(key: string): string | null {
  if (key === ' ' || key === 'Spacebar') return 'Space';
  if (key === '+') return '=';
  if (key.length === 1) return key.toUpperCase();
  if (/^F\d{1,2}$/.test(key)) return key;
  return namedKeys.has(key) ? key : null;
}

export function acceleratorFromEvent(
  event: KeyEventLike,
  platform: 'mac' | 'other' = 'other',
): string | null {
  if (event.isComposing || (platform === 'other' && event.metaKey)) return null;
  // Option 会改变 event.key（如 Option+Z 为 Ω）；快捷键仍按相应字母/数字键识别。
  const physicalKey =
    platform === 'mac' && event.altKey
      ? event.code?.match(/^(?:Key([A-Z])|Digit([0-9]))$/)
      : undefined;
  const key = normalizeKey(physicalKey?.[1] ?? physicalKey?.[2] ?? event.key);
  if (!key) return null;
  const parts: string[] = [];
  if (platform === 'mac') {
    if (event.metaKey) parts.push('Mod');
    if (event.ctrlKey) parts.push('Ctrl');
  } else if (event.ctrlKey) parts.push('Mod');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  parts.push(key);
  return parts.join('+');
}

export function isAccelerator(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 32) return false;
  const parts = value.split('+');
  const key = parts.at(-1)!;
  if (normalizeKey(key) !== key) return false;
  const modifiers = parts.slice(0, -1);
  return modifiers.every((part) => ['Mod', 'Ctrl', 'Alt', 'Shift'].includes(part));
}

export function isDigitFamily(accelerator: string): boolean {
  return /\+[1-9]$/.test(accelerator);
}

function modifierPart(accelerator: string): string {
  return accelerator.slice(0, accelerator.lastIndexOf('+'));
}

function matchesAccelerator(
  accelerator: string | null,
  event: KeyEventLike,
  platform: 'mac' | 'other',
  family?: 'digit',
): boolean {
  if (!accelerator) return false;
  const pressed = acceleratorFromEvent(event, platform);
  if (!pressed) return false;
  if (pressed === accelerator) return true;
  if (family !== 'digit' || !isDigitFamily(accelerator)) return false;
  const digit = digitFromEvent(event);
  return digit !== null && modifierPart(pressed) === modifierPart(accelerator);
}

export function digitFromEvent(event: KeyEventLike): number | null {
  const fromCode = event.code?.match(/^Digit([1-9])$/)?.[1];
  if (fromCode) return Number(fromCode);
  return /^[1-9]$/.test(event.key) ? Number(event.key) : null;
}

const sharedBrowserActions: ShortcutActionId[] = [
  'find-in-document',
  'zoom-in',
  'zoom-out',
  'zoom-reset',
];

export function matchShortcut(
  bindings: KeybindingMap,
  event: KeyEventLike,
  scope: ShortcutScope,
  platform: 'mac' | 'other' = 'other',
): ShortcutActionId | null {
  for (const action of shortcutActions) {
    if (
      action.scope !== scope &&
      !(scope === 'browser' && sharedBrowserActions.includes(action.id))
    )
      continue;
    if (matchesAccelerator(bindings[action.id], event, platform, action.family)) return action.id;
  }
  // 主键盘上的 + 往往需要按住 Shift，兼容 Ctrl+= 和 Ctrl++。
  if (
    scope === 'browser' &&
    bindings['zoom-in'] === 'Mod+=' &&
    event.key === '+' &&
    matchesAccelerator('Mod+Shift+=', event, platform)
  )
    return 'zoom-in';
  return null;
}

export interface ShortcutConflict {
  accelerator: string;
  actionIds: ShortcutActionId[];
}

/** digit 族按“修饰键 + 1…9”展开比较；跨作用域也算冲突（派发顺序不可依赖）。 */
export function findShortcutConflicts(bindings: KeybindingMap): ShortcutConflict[] {
  const used = new Map<string, ShortcutActionId[]>();
  const push = (accelerator: string, id: ShortcutActionId) => {
    const list = used.get(accelerator);
    if (list) list.push(id);
    else used.set(accelerator, [id]);
  };
  for (const action of shortcutActions) {
    const accelerator = bindings[action.id];
    if (!accelerator) continue;
    if (action.family === 'digit' && isDigitFamily(accelerator)) {
      const prefix = modifierPart(accelerator);
      for (let digit = 1; digit <= 9; digit++) push(`${prefix}+${digit}`, action.id);
    } else push(accelerator, action.id);
  }
  return [...used.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([accelerator, actionIds]) => ({ accelerator, actionIds }));
}

const displayKeys: Record<string, string> = {
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Escape: 'Esc',
  Enter: '↵',
  Backspace: '⌫',
  Delete: 'Del',
  Space: 'Space',
};

export function acceleratorKeys(
  accelerator: string | null,
  platform: 'mac' | 'other',
  family?: 'digit',
): string[] {
  if (!accelerator) return [];
  const parts = accelerator.split('+');
  const key = parts.pop()!;
  const chips = parts.map((part) => {
    if (part === 'Mod') return platform === 'mac' ? '⌘' : 'Ctrl';
    if (part === 'Ctrl') return platform === 'mac' ? '⌃' : 'Ctrl';
    if (part === 'Shift') return '⇧';
    if (part === 'Alt') return platform === 'mac' ? '⌥' : 'Alt';
    return part;
  });
  const label = displayKeys[key] ?? key;
  chips.push(family === 'digit' && isDigitFamily(accelerator) ? `${label}…9` : label);
  return chips;
}

export function shortcutGroups(): Array<{ title: string; actions: ShortcutAction[] }> {
  const groups: Array<{ title: string; actions: ShortcutAction[] }> = [];
  for (const action of shortcutActions) {
    const last = groups.at(-1);
    if (last && last.title === action.group) last.actions.push(action);
    else groups.push({ title: action.group, actions: [action] });
  }
  return groups;
}
