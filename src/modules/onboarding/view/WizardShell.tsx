import { useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { cn } from '../../../ui/lib/cn';
import { OnboardingWindowBar } from './onboarding-window-bar';
import { Button } from '../../../ui/button';

type WizardShellProps = {
  step: number;
  stepCount: number;
  onBack?: () => void;
  onSkip?: () => void;
  footer?: string;
  outro: boolean;
  children: ReactNode;
};

export function WizardShell({
  step,
  stepCount,
  onBack,
  onSkip,
  footer,
  outro,
  children,
}: WizardShellProps) {
  // 进退方向决定内容滑入的水平朝向：前进从右进、后退从左回；首屏为 0，不播放入场。
  const [motionStep, setMotionStep] = useState({ step, direction: 0 });
  if (motionStep.step !== step) {
    setMotionStep({ step, direction: step > motionStep.step ? 1 : -1 });
  }
  const { direction } = motionStep;

  return (
    <div className="grid h-dvh grid-rows-[auto_1fr_auto] theme-light bg-surface text-ink">
      <OnboardingWindowBar>
        {stepCount > 1 && (
          <div
            aria-label={`第 ${step + 1} 步，共 ${stepCount} 步`}
            className="flex items-center gap-2"
            role="group"
          >
            {Array.from({ length: stepCount }, (_, index) => (
              <span
                aria-current={index === step ? 'step' : undefined}
                className={cn(
                  'h-1.5 rounded-full transition-all duration-slower',
                  index === step ? 'w-5 bg-accent' : 'w-1.5 bg-line-strong',
                )}
                key={index}
              />
            ))}
          </div>
        )}
      </OnboardingWindowBar>
      <div
        className={cn(
          'grid min-h-0 justify-items-center overflow-y-auto p-6 [@media(max-height:640px)]:p-4',
          outro ? '@container-size content-center-safe' : 'content-start',
        )}
      >
        <div
          className={cn(
            'w-full motion-reduce:animate-none',
            outro ? 'max-w-4xl' : 'max-w-105 pt-16 [@media(max-height:640px)]:pt-2',
            direction > 0 && 'animate-step-in-next',
            direction < 0 && 'animate-step-in-prev',
          )}
          key={step}
        >
          {children}
        </div>
      </div>
      <div className="grid grid-cols-[minmax(5rem,1fr)_minmax(0,26.25rem)_minmax(5rem,1fr)] items-center gap-4 px-6 pb-4 [@media(max-height:560px)]:pb-3">
        <div className="justify-self-start">
          {onBack && (
            <Button className="text-ink-3" onClick={onBack} variant="ghost">
              <ArrowLeft aria-hidden="true" />
              上一步
            </Button>
          )}
        </div>
        <p className="text-center text-xs text-ink-3">
          {footer ?? '所有数据本地存储，不上传服务器'}
        </p>
        {onSkip ? (
          <Button className="justify-self-end text-ink-3" onClick={onSkip} variant="ghost">
            {outro && step + 1 === stepCount ? '进入 Dela' : '跳过'}
            <ArrowRight aria-hidden="true" />
          </Button>
        ) : (
          <div />
        )}
      </div>
    </div>
  );
}
