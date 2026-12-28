import { describe, expect, it } from 'vitest';
import { cn } from './cn';

describe('cn', () => {
  it('自定义圆角按同类覆盖', () => {
    expect(cn('rounded-control', 'rounded-card')).toBe('rounded-card');
  });

  it('自定义阴影、层级、容器与时长 token 按同类覆盖', () => {
    expect(cn('shadow-hairline', 'shadow-focus')).toBe('shadow-focus');
    expect(cn('z-drawer', 'z-overlay')).toBe('z-overlay');
    expect(cn('max-w-message', 'max-w-md')).toBe('max-w-md');
    expect(cn('max-w-chat', 'max-w-3xl')).toBe('max-w-3xl');
    expect(cn('duration-fast', 'duration-slow')).toBe('duration-slow');
  });
});
