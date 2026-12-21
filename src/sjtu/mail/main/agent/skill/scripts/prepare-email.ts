import { emailDraftSchema, prepareEmail } from '../../../prepared';
import { tool } from '@dela/harness/domain-tools';

export const prepareEmailTool = tool(
  'Create an email draft with optional attachment references. The user reviews and sends it.',
  emailDraftSchema,
  prepareEmail,
);
