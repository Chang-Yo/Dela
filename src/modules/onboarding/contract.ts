import { z } from 'zod';
import { defineContract } from '@dela-agent/platform/contract';

export interface OnboardingState {
  consented: boolean;
  completedVersion: number;
}

export const onboardingContract = defineContract('onboarding', {
  state: { input: z.undefined(), output: z.custom<OnboardingState>() },
  complete: { input: z.int().positive(), output: z.void() },
  installMagpiePlugin: { input: z.undefined(), output: z.boolean() },
  magpiePluginStatus: {
    input: z.undefined(),
    output: z.enum(['installed', 'not-installed', 'unavailable']),
  },
});
