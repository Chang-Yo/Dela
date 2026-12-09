import { z } from 'zod';
import { getShuiyuanState } from '../../../api';
import { tool } from '../../../../../../core/capabilities/domain-tools';

export const shuiyuanStatusTool = tool(
  'Check whether a Shuiyuan account is linked locally. This does not verify the login online.',
  z.object({}).strict(),
  () => getShuiyuanState(),
);
