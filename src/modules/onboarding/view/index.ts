// 首启向导的渲染端出口：模块的引导步骤共用这里的控件。
import { lazy } from 'react';

export { StepButton, StepSelect, type StepButtonState } from './step-controls';
export { StepGuide } from './step-guide';
export { TokenStep } from './token-step';
export { onboardingClient } from './client';
export { MagpieControl } from './MagpieControl';
export { initialLaunchStage, isSmokeTest, readOnboardingState } from './onboarding-state';
// 结束语与主界面同时渲染，按需加载会让主界面先露出来。
export { CompletionOverlay } from './CompletionOverlay';

export const OnboardingFlow = lazy(() =>
  import('./OnboardingFlow').then((module) => ({ default: module.OnboardingFlow })),
);
