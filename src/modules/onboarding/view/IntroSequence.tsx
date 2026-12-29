import { useEffect, useState, useTransition } from 'react';
import { ArrowRight } from 'lucide-react';
import logo from '../../../../assets/Dela_Logo.png';
import { Button } from '../../../ui/button';
import { useMediaQuery } from '../../../ui/hooks/use-media-query';
import { cn } from '../../../ui/lib/cn';
import { settingsClient } from '../../settings/view';
import { ConsentCheckboxes } from './ConsentCheckboxes';
import { HandwritingLine } from './intro-handwriting';
import { OnboardingWindowBar } from './onboarding-window-bar';

const introVideos = import.meta.glob<{ default: string }>(
  '../../../../assets/onboarding-video.webm',
  {
    eager: true,
  },
);
const introVideoUrl = Object.values(introVideos)[0]?.default;

const videoFadeSeconds = 0.6;
const logoAtSeconds = 3.2;
const logoSeconds = 0.75;
const nameAtSeconds = 4.2;
const ruleAtSeconds = 4.95;
const ruleSeconds = 0.55;
const quoteAtSeconds = 5.2;
const authorAtSeconds = 7.6;
const ctaAtSeconds = 8.9;
const ctaSeconds = 0.65;
const leaveSeconds = 0.35;

export function IntroSequence({ onAgree }: { onAgree: () => void }) {
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [ctaTimerDone, setCtaTimerDone] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [termsChecked, setTermsChecked] = useState(false);
  const [riskChecked, setRiskChecked] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [pending, startTransition] = useTransition();

  const instant = reduced || skipped;
  const settled = instant || ctaTimerDone;
  const canEnter = termsChecked && riskChecked && settled && !pending && !leaving;

  useEffect(() => {
    if (reduced || skipped) return;
    const timer = setTimeout(() => setCtaTimerDone(true), ctaAtSeconds * 1000);
    return () => clearTimeout(timer);
  }, [reduced, skipped]);

  const agree = () => {
    if (!canEnter) return;
    setSaveFailed(false);
    startTransition(() =>
      settingsClient.recordConsent().then(
        () => (reduced ? onAgree() : setLeaving(true)),
        () => setSaveFailed(true),
      ),
    );
  };

  return (
    <div
      className={cn(
        'relative flex h-dvh flex-col theme-light bg-surface text-ink',
        leaving && 'animate-fade-out',
      )}
      data-onboarding-intro=""
      onAnimationEnd={(event) => {
        if (leaving && event.target === event.currentTarget) onAgree();
      }}
      style={{ animationDuration: `${leaveSeconds}s` }}
    >
      <div
        className={cn(
          'pointer-events-none absolute inset-0 overflow-hidden',
          !instant && 'animate-fade-in motion-reduce:animate-none',
        )}
        style={instant ? undefined : { animationDuration: `${videoFadeSeconds}s` }}
      >
        {introVideoUrl && (
          <video
            autoPlay
            className="size-full object-cover"
            loop
            muted
            playsInline
            src={introVideoUrl}
          />
        )}
        <div
          className={cn(
            'absolute inset-0 backdrop-blur-md',
            !instant && 'animate-blur-deepen motion-reduce:animate-none',
          )}
        />
        <div
          className={cn(
            'intro-backdrop-veil absolute inset-0',
            !instant && 'animate-fade-in motion-reduce:animate-none',
          )}
          style={
            instant
              ? undefined
              : {
                  animationDelay: `${logoAtSeconds}s`,
                  animationDuration: '1.2s',
                }
          }
        />
      </div>

      <OnboardingWindowBar />

      <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-6 [@media(max-height:640px)]:py-3">
        {!settled && (
          <Button
            className="absolute right-6 top-4 z-10 text-ink-3"
            onClick={() => setSkipped(true)}
            variant="ghost"
          >
            跳过
          </Button>
        )}

        <div className="relative flex flex-col items-center">
          <div className="relative grid place-items-center">
            <div
              aria-hidden="true"
              className={cn(
                'intro-logo-aura pointer-events-none absolute size-52 rounded-full [@media(max-height:640px)]:size-36',
                !instant && 'animate-fade-in motion-reduce:animate-none',
              )}
              style={
                instant
                  ? undefined
                  : {
                      animationDelay: `${logoAtSeconds}s`,
                      animationDuration: `${logoSeconds}s`,
                    }
              }
            />
            <img
              alt="Dela"
              className={cn(
                'relative size-44 [@media(max-height:640px)]:size-28',
                !instant && 'animate-intro-emblem motion-reduce:animate-none',
              )}
              src={logo}
              style={
                instant
                  ? undefined
                  : {
                      animationDelay: `${logoAtSeconds}s`,
                      animationDuration: `${logoSeconds}s`,
                      ...{ '--rise-distance': '14px' },
                    }
              }
            />
          </div>
          <HandwritingLine
            charDelay={0.2}
            className="mt-5 font-script text-6xl text-ink [@media(max-height:640px)]:mt-2 [@media(max-height:640px)]:text-5xl"
            delay={nameAtSeconds}
            duration={0.5}
            instant={instant}
            line="name"
          />
          <div
            aria-hidden="true"
            className={cn(
              'intro-hairline mt-6 h-px w-24 [@media(max-height:640px)]:mt-3',
              !instant && 'animate-rule-expand motion-reduce:animate-none',
            )}
            style={
              instant
                ? undefined
                : {
                    animationDelay: `${ruleAtSeconds}s`,
                    animationDuration: `${ruleSeconds}s`,
                  }
            }
          />
          <div className="mt-6 flex flex-col items-end gap-1.5 [@media(max-height:640px)]:mt-3">
            <HandwritingLine
              charDelay={0.06}
              className="font-script text-3xl text-ink [@media(max-height:640px)]:text-2xl"
              delay={quoteAtSeconds}
              duration={0.42}
              instant={instant}
              line="quote"
            />
            <HandwritingLine
              charDelay={0.09}
              className="font-script text-2xl text-ink [@media(max-height:640px)]:text-xl"
              delay={authorAtSeconds}
              duration={0.4}
              instant={instant}
              line="author"
            />
          </div>
        </div>

        <div
          className={cn(
            'mt-8 flex w-full max-w-md flex-col items-center gap-4 [@media(max-height:640px)]:mt-5 [@media(max-height:640px)]:gap-3',
            !instant && 'animate-rise-in motion-reduce:animate-none',
            !settled && 'pointer-events-none',
          )}
          style={
            instant
              ? undefined
              : {
                  animationDelay: `${ctaAtSeconds}s`,
                  animationDuration: `${ctaSeconds}s`,
                }
          }
        >
          <button
            className="inline-flex items-center gap-2 rounded-full bg-ink px-7 py-2.5 text-sm font-medium text-surface shadow-btn transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-45"
            disabled={!canEnter}
            onClick={agree}
            type="button"
          >
            <span>开始配置个人资料</span>
            <ArrowRight aria-hidden="true" className="size-4" />
          </button>

          {saveFailed && !pending && (
            <p className="text-xs text-danger" role="alert">
              同意记录保存失败，请重试。
            </p>
          )}

          <div className="w-full rounded-card border border-line/80 bg-surface/75 px-4 py-3 shadow-card backdrop-blur-md">
            <ConsentCheckboxes
              disabled={pending || leaving}
              onRiskChange={setRiskChecked}
              onTermsChange={setTermsChecked}
              riskChecked={riskChecked}
              termsChecked={termsChecked}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
