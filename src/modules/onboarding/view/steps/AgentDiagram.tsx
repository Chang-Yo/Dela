import { useId, useState } from 'react';
import dela from '../../../../../assets/Dela_Logo.png';
import claude from '../../../../../assets/onboarding/claude.svg';
import dsh from '../../../../../assets/onboarding/dsh.svg';
import magpie from '../../../../../assets/onboarding/magpie.svg';
import openai from '../../../../../assets/onboarding/openai.svg';
import { useMediaQuery } from '../../../../ui/hooks/use-media-query';
import motion from './magpie.module.css';

const wing =
  'M29.8 18.3L26 19L22 21L17 23.5L14.6 24.7L10.6 26.4L6 29V32L9 31.5L12.5 32L16.4 31.8L19 31.4L24 28.8L28.5 24L30.6 21.4Z';

export function AgentDiagram() {
  const id = useId();
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [moving, setMoving] = useState(true);
  const bird = `#${id}-bird`;

  return (
    <svg
      aria-hidden="true"
      className="hidden w-28 shrink-0 select-none self-center text-ink-3 @lg:block @xl:w-36 @2xl:w-47 @2xl:self-start"
      viewBox="0 0 192 448"
    >
      <path
        className={reduced ? undefined : motion.flow}
        d="M96 102V194 M96 259V393 M96 307H26V338 M96 307H166V338"
        fill="none"
        stroke="currentColor"
        strokeDasharray="3 5"
        strokeLinecap="round"
        strokeWidth="1.5"
      />
      <image href={dela} x="54" y="12" width="84" height="84" />
      <svg
        x="64"
        y="192"
        width="64"
        height="64"
        viewBox="0 0 44 44"
        className="overflow-visible"
        onMouseEnter={() => setMoving(true)}
        onAnimationEnd={() => setMoving(false)}
      >
        <defs>
          <image id={`${id}-bird`} href={magpie} width="44" height="44" />
          <clipPath id={`${id}-body`}>
            <path clipRule="evenodd" d={`M16 0H44V44H0V26.4H10.6L13 24.2L16 19Z ${wing}`} />
          </clipPath>
          <clipPath id={`${id}-tail`}>
            <path d="M0 0H17L17.2 19.6L14 25L10.6 26.4H0Z" />
          </clipPath>
          <clipPath id={`${id}-wing`}>
            <path d={wing} />
          </clipPath>
        </defs>
        {moving && !reduced ? (
          <g className={motion.bird}>
            <use href={bird} clipPath={`url(#${id}-body)`} />
            <use href={bird} clipPath={`url(#${id}-tail)`} className={motion.tail} />
            <use href={bird} clipPath={`url(#${id}-wing)`} className={motion.wing} />
          </g>
        ) : (
          <use href={bird} />
        )}
      </svg>
      <image href={dsh} x="0" y="348" width="52" height="40" />
      <image href={openai} x="56" y="380" width="80" height="80" />
      <image href={claude} x="146" y="348" width="40" height="40" />
    </svg>
  );
}
