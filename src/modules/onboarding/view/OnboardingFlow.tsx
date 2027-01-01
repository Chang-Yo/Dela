import { useState } from 'react';
import type { OnboardingStep, ViewDefinition } from '../../../app/module';
import type { OnboardingState } from '../contract';
import { LlmStep } from './steps/LlmStep';
import { DocumentStep } from './steps/DocumentStep';
import { ConsentStep } from './ConsentStep';
import { IntroSequence } from './IntroSequence';
import { WizardShell } from './WizardShell';
import { onboardingClient } from './client';
import { needsStep } from './onboarding-state';

type OnboardingFlowProps = OnboardingState & {
  views: ViewDefinition[];
  onWizardDone: () => void;
  onConsentDone: () => void;
};

export function OnboardingFlow({
  views,
  consented,
  completedVersion,
  onConsentDone,
  onWizardDone,
}: OnboardingFlowProps) {
  const returning = consented || completedVersion > 0;
  const moduleSteps = views.flatMap((view) => view.onboarding ?? []);
  const steps: OnboardingStep[] = [
    ...moduleSteps.filter((item) => !item.position),
    { component: LlmStep },
    { component: DocumentStep, footer: '文档只在 Agent 读取时上传到 MinerU' },
    ...moduleSteps.filter((item) => item.position === 'after-document'),
    ...moduleSteps.filter((item) => item.position === 'outro'),
  ];
  const wizardSteps = steps.filter((item) => needsStep(item, { consented, completedVersion }));
  const [step, setStep] = useState(0);
  const [accepted, setAccepted] = useState(false);

  const lastStep = step === wizardSteps.length - 1;
  const advance = () => {
    if (!lastStep) return setStep(step + 1);
    const version = Math.max(...wizardSteps.map(({ since = 1 }) => since));
    void onboardingClient.complete(version).catch(() => {});
    if (returning) onConsentDone();
    else onWizardDone();
  };
  const back = () => {
    if (step > 0) setStep(step - 1);
  };
  const accept = () => {
    if (wizardSteps.length === 0) onConsentDone();
    else setAccepted(true);
  };

  if (!consented && !accepted) {
    return returning ? (
      <ConsentStep canBackup onAgree={accept} />
    ) : (
      <IntroSequence onAgree={accept} />
    );
  }

  const { component: CurrentStep, footer, position } = wizardSteps[step]!;
  return (
    <WizardShell
      onBack={step > 0 ? back : undefined}
      onSkip={advance}
      step={step}
      stepCount={wizardSteps.length}
      footer={footer}
      outro={position === 'outro'}
    >
      <CurrentStep onDone={advance} />
    </WizardShell>
  );
}
