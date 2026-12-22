import { useState } from 'react';
import type { OnboardingStep, ViewDefinition } from '../../../../../../host/module';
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

/** 新用户走完整引导，老用户确认条款后只展示新增步骤。 */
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
    { component: PluginStep },
  ];
  const wizardSteps = steps.filter(({ since = 1 }) => since > completedVersion);
  const [introDone, setIntroDone] = useState(completed);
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

  if (!introDone) {
    return <IntroSequence onStart={() => setIntroDone(true)} />;
  }

  // 两份条款都同意后才进入向导。已有本机数据的用户可以先导出备份。
  if (!consented) return <ConsentStep canBackup={completed} onAgree={accept} />;

  const { component: CurrentStep, footer } = wizardSteps[step]!;
  return (
    <WizardShell
      onBack={step > 0 ? back : undefined}
      onSkip={advance}
      step={step}
      stepCount={wizardSteps.length}
      footer={footer}
    >
      <CurrentStep onDone={advance} />
    </WizardShell>
  );
}
