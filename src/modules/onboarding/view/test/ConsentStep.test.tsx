// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { legalLinks } from '../../../settings/contract';

// 契约客户端在模块加载时取 bridge，须先于导入页面装好；jsdom 缺少 AnimationEvent，
// 提前补齐让 React 监听标准 animationend 事件。
vi.hoisted(() => {
  if (!('AnimationEvent' in window)) {
    Object.defineProperty(window, 'AnimationEvent', { value: Event, configurable: true });
  }
  window.dela = {
    bridge: {
      invoke: async (channel: string) =>
        channel === 'onboarding:magpiePluginStatus' ? 'unavailable' : undefined,
      subscribe: () => () => {},
    },
  } as unknown as NonNullable<typeof window.dela>;
});
import { ConsentStep } from '../ConsentStep';
import { IntroSequence } from '../IntroSequence';
import { OnboardingFlow } from '../OnboardingFlow';
import { CompletionOverlay, initialLaunchStage } from '../index';

let container: HTMLDivElement;
let root: Root;

function stubReducedMotion(matches: boolean) {
  vi.stubGlobal('matchMedia', () => ({
    matches,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  stubReducedMotion(true);
  localStorage.clear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function button(text: string) {
  const element = [...container.querySelectorAll('button')].find((item) =>
    item.textContent?.includes(text),
  );
  if (!element) throw new Error(`找不到按钮：${text}`);
  return element;
}

function link(text: string) {
  const element = [...container.querySelectorAll('a')].find((item) =>
    item.textContent?.includes(text),
  );
  if (!element) throw new Error(`找不到链接：${text}`);
  return element;
}

function checkboxes() {
  return [...container.querySelectorAll<HTMLButtonElement>('[data-slot="checkbox"]')];
}

it('老用户更新页说明条款变更，双勾选前禁用按钮，外链走系统浏览器且不触发勾选', async () => {
  const invoke = vi.spyOn(window.dela!.bridge, 'invoke');
  try {
    const onAgree = vi.fn();
    await act(async () => root.render(<ConsentStep canBackup onAgree={onAgree} />));
    expect(container.textContent).toContain('我们的条款做了一些更改');
    expect(button('同意并继续').disabled).toBe(true);

    await act(async () => link('《使用条款》').click());
    await act(async () => link('《隐私条款》').click());
    expect(invoke).toHaveBeenCalledWith('browser:openExternal', legalLinks.terms);
    expect(invoke).toHaveBeenCalledWith('browser:openExternal', legalLinks.privacy);

    const [termsBox, riskBox] = checkboxes();
    expect(termsBox!.getAttribute('aria-checked')).toBe('false');
    expect(riskBox!.getAttribute('aria-checked')).toBe('false');

    await act(async () => termsBox!.click());
    expect(button('同意并继续').disabled).toBe(true);

    await act(async () => riskBox!.click());
    expect(button('同意并继续').disabled).toBe(false);
    expect(onAgree).not.toHaveBeenCalled();

    await act(async () => button('同意并继续').click());
    expect(invoke).toHaveBeenCalledWith('settings:recordConsent', undefined);
    expect(onAgree).toHaveBeenCalledTimes(1);
  } finally {
    invoke.mockRestore();
  }
});

it('接受记录保存失败时停在条款更新页，重试成功后才放行并防止重复提交', async () => {
  const invoke = vi
    .spyOn(window.dela!.bridge, 'invoke')
    .mockRejectedValueOnce(new Error('write failed'));
  try {
    const onAgree = vi.fn();
    await act(async () => root.render(<ConsentStep canBackup onAgree={onAgree} />));
    for (const box of checkboxes()) await act(async () => box.click());
    await act(async () => button('同意并继续').click());
    expect(onAgree).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('保存失败');

    let finish!: () => void;
    const write = new Promise<void>((resolve) => {
      finish = resolve;
    });
    invoke.mockReturnValueOnce(write);
    await act(async () => button('同意并继续').click());
    expect(button('同意并继续').disabled).toBe(true);
    await act(async () => button('同意并继续').click());
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(onAgree).not.toHaveBeenCalled();

    await act(async () => finish());
    expect(onAgree).toHaveBeenCalledOnce();
  } finally {
    invoke.mockRestore();
  }
});

it('首屏动画点击跳过只定格到交互态，完成双勾选后才记录同意并进入下一步', async () => {
  stubReducedMotion(false);
  const invoke = vi.spyOn(window.dela!.bridge, 'invoke');
  try {
    const onAgree = vi.fn();
    await act(async () => root.render(<IntroSequence onAgree={onAgree} />));
    expect(button('开始配置个人资料').disabled).toBe(true);

    await act(async () => button('跳过').click());
    expect(onAgree).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
    expect(button('开始配置个人资料').disabled).toBe(true);

    for (const box of checkboxes()) await act(async () => box.click());
    expect(button('开始配置个人资料').disabled).toBe(false);

    await act(async () => button('开始配置个人资料').click());
    expect(invoke).toHaveBeenCalledWith('settings:recordConsent', undefined);
    expect(onAgree).not.toHaveBeenCalled();

    const intro = container.querySelector<HTMLElement>('[data-onboarding-intro]')!;
    await act(async () => intro.dispatchEvent(new Event('animationend', { bubbles: true })));
    expect(onAgree).toHaveBeenCalledOnce();
  } finally {
    invoke.mockRestore();
  }
});

it('新用户在首屏直接同意后进入向导，不再展示独立条款页', async () => {
  const enterApp = vi.fn();
  const finishIntro = vi.fn();
  const stepOne = vi.fn(() => null);
  const views = [{ pages: {}, onboarding: { component: stepOne } }];
  await act(async () =>
    root.render(
      <OnboardingFlow
        views={views}
        consented={false}
        completedVersion={0}
        onConsentDone={enterApp}
        onWizardDone={finishIntro}
      />,
    ),
  );
  expect(container.querySelector('[data-onboarding-intro]')).not.toBeNull();
  for (const box of checkboxes()) await act(async () => box.click());
  await act(async () => button('开始配置个人资料').click());
  expect(container.querySelector('[data-onboarding-intro]')).toBeNull();
  expect(container.textContent).not.toContain('我们的条款做了一些更改');
  expect(stepOne).toHaveBeenCalled();
});

it('向导结束时，结束语在首次同步渲染就能遮住主界面', () => {
  act(() => root.render(<CompletionOverlay onFinished={vi.fn()} />));
  expect(container.querySelector('[data-onboarding-completion]')).not.toBeNull();
});

it.each([
  [0, '跳过'],
  [1, '完成配置'],
  [2, '跳过'],
] as const)(
  '已同意条款且引导记录为 %i 时，只补一次 Magpie 引导',
  async (completedVersion, action) => {
    const state = { consented: true, completedVersion };
    expect(initialLaunchStage(state)).toBe('flow');
    const enterApp = vi.fn();
    const invoke = vi.spyOn(window.dela!.bridge, 'invoke');
    try {
      await act(async () =>
        root.render(
          <QueryClientProvider client={new QueryClient()}>
            <OnboardingFlow
              {...state}
              views={[{ pages: {}, onboarding: { component: () => null, since: 2 } }]}
              onConsentDone={enterApp}
              onWizardDone={vi.fn()}
            />
          </QueryClientProvider>,
        ),
      );
      expect(invoke).toHaveBeenCalledWith('onboarding:magpiePluginStatus', undefined);
      await act(async () => button(action).click());
      expect(invoke).toHaveBeenCalledWith('onboarding:complete', 3);
      expect(enterApp).toHaveBeenCalledOnce();
      expect(initialLaunchStage({ consented: true, completedVersion: 3 })).toBe('app');
    } finally {
      invoke.mockRestore();
    }
  },
);

it('老用户同意新条款后只补新增步骤，跳过后下次更新条款不再重复', async () => {
  const enterApp = vi.fn();
  const finishIntro = vi.fn();
  const newStep = vi.fn(() => null);
  const views = [
    { pages: {}, onboarding: { component: () => null } },
    {
      pages: {},
      onboarding: { component: newStep, position: 'after-document' as const, since: 2 },
    },
  ];
  const acceptTerms = async (completedVersion: number) => {
    await act(async () =>
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <OnboardingFlow
            key={completedVersion}
            views={views}
            consented={false}
            completedVersion={completedVersion}
            onConsentDone={enterApp}
            onWizardDone={finishIntro}
          />
        </QueryClientProvider>,
      ),
    );
    expect(container.querySelector('[data-onboarding-intro]')).toBeNull();
    for (const box of checkboxes()) await act(async () => box.click());
    await act(async () => button('同意并继续').click());
  };

  const invoke = vi.spyOn(window.dela!.bridge, 'invoke');
  try {
    await acceptTerms(1);
    expect(enterApp).not.toHaveBeenCalled();
    expect(newStep).toHaveBeenCalled();
    await act(async () => button('跳过').click());
    expect(enterApp).not.toHaveBeenCalled();
    await act(async () => button('跳过').click());
    expect(invoke).toHaveBeenCalledWith('onboarding:complete', 3);
    expect(enterApp).toHaveBeenCalledOnce();
    expect(initialLaunchStage({ consented: false, completedVersion: 3 })).toBe('flow');
    await acceptTerms(3);
    expect(enterApp).toHaveBeenCalledTimes(2);
    expect(finishIntro).not.toHaveBeenCalled();
  } finally {
    invoke.mockRestore();
  }
});
