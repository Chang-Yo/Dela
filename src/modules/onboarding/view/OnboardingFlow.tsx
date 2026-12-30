import { useState } from 'react';
import type { OnboardingStep, ViewDefinition } from '../../../app/module';
import { LlmStep } from './steps/LlmStep';
import { DocumentStep } from './steps/DocumentStep';
import { PluginStep } from './steps/PluginStep';
import { ConsentStep } from './ConsentStep';
import { IntroSequence } from './IntroSequence';
import { WizardShell } from './WizardShell';
import { onboardingClient } from './client';

type OnboardingFlowProps = {
  views: ViewDefinition[];
  completedVersion: number;
  onWizardDone: () => void;
  onConsentDone: () => void;
};

/** 新用户在首屏完成条款确认后进入向导；老用户确认更新后只展示新增步骤。 */
export function OnboardingFlow({
  views,
  completedVersion,
  onConsentDone,
  onWizardDone,
}: OnboardingFlowProps) {
  const completed = completedVersion > 0;
  const moduleSteps = views.flatMap((view) => view.onboarding ?? []);
  const steps: OnboardingStep[] = [
    ...moduleSteps.filter((item) => !item.position),
    { component: LlmStep },
    { component: DocumentStep, footer: '文档只在 Agent 读取时上传到 MinerU' },
    ...moduleSteps.filter((item) => item.position === 'after-document'),
    { component: PluginStep, footer: '使用校园工具时，请保持 Dela 在后台运行' },
  ];
  const wizardSteps = steps.filter(({ since = 1 }) => since > completedVersion);
  const [step, setStep] = useState(0);
  const [consented, setConsented] = useState(false);

  const lastStep = step === wizardSteps.length - 1;
  const advance = () => {
    if (!lastStep) return setStep(step + 1);
    const version = Math.max(...wizardSteps.map(({ since = 1 }) => since));
    void onboardingClient.complete(version).catch(() => {});
    if (completed) onConsentDone();
    else onWizardDone();
  };
  const back = () => {
    if (step > 0) setStep(step - 1);
  };
  const accept = () => {
    if (wizardSteps.length === 0) onConsentDone();
    else setConsented(true);
  };

  if (!consented) {
    return completed ? (
      <ConsentStep canBackup onAgree={accept} />
    ) : (
      <IntroSequence onAgree={accept} />
    );
  }

  const { component: CurrentStep, footer } = wizardSteps[step]!;
  return (
    <WizardShell
      onBack={step > 0 ? back : undefined}
      onSkip={advance}
      step={step}
      stepCount={wizardSteps.length}
      footer={footer}
      wide={CurrentStep === PluginStep}
    >
      <CurrentStep onDone={advance} />
    </WizardShell>
  );
}
