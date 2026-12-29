// 首启向导的渲染端出口：模块的引导步骤共用这里的控件。
import { lazy } from 'react';

export { StepButton, StepSelect, type StepButtonState } from './step-controls';
export { StepGuide } from './step-guide';
export { TokenStep } from './token-step';
export { onboardingClient } from './client';
export { MagpieControl } from './MagpieControl';
export { isSmokeTest, readOnboardingState } from './onboarding-state';

export const OnboardingFlow = lazy(() =>
  import('./OnboardingFlow').then((module) => ({ default: module.OnboardingFlow })),
);
export const CompletionOverlay = lazy(() =>
  import('./CompletionOverlay').then((module) => ({ default: module.CompletionOverlay })),
);
