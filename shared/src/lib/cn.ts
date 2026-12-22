import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// 让 tailwind-merge 能识别桌面主题里的额外样式名。
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      radius: ['chip', 'control', 'card', 'window'],
      shadow: [
        'hairline',
        'hairline-strong',
        'focus',
        'invalid',
        'tooltip',
        'thumb',
        'inset-highlight',
        'btn',
        'card',
        'raised',
        'overlay',
      ],
      ease: ['out-strong'],
    },
    classGroups: {
      z: [{ z: ['drawer', 'scrim', 'overlay', 'takeover', 'toast'] }],
      duration: [{ duration: ['fast', 'base', 'slow', 'slower'] }],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
