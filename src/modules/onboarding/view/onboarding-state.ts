import type { OnboardingStep, ViewDefinition } from '../../../app/module';
import type { OnboardingState } from '../contract';
import { onboardingClient } from './client';

// 冒烟与自动化由 main 或各 smoke 脚本在页面 URL 上注入该参数，整个引导直接短路。
export const isSmokeTest = new URLSearchParams(window.location.search).has('smoke-test');

// 开发时用 `VITE_REPLAY_ONBOARDING=1 pnpm dev` 每次启动都完整重播引导，不读本机记录。
const replayOnboarding = import.meta.env.DEV && import.meta.env.VITE_REPLAY_ONBOARDING === '1';

const freshInstall: OnboardingState = { consented: false, completedVersion: 0 };

// 条款仍有效时只补看新增的介绍页，保留用户之前跳过账号配置的选择。
export function needsStep({ since = 1, position }: OnboardingStep, state: OnboardingState) {
  return since > state.completedVersion && (!state.consented || position === 'outro');
}

export function initialLaunchStage(state: OnboardingState | undefined, views: ViewDefinition[]) {
  if (isSmokeTest) return 'app';
  if (!state) return undefined;
  if (!state.consented) return 'flow';
  return views.some(({ onboarding }) => onboarding && needsStep(onboarding, state))
    ? 'flow'
    : 'app';
}

export function readOnboardingState(): Promise<OnboardingState> {
  if (replayOnboarding) return Promise.resolve(freshInstall);
  return onboardingClient.state().catch(() => freshInstall);
}
