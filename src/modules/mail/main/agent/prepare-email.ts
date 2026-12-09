import { emailDraftSchema, prepareEmail } from '../drafts';
import { tool } from '../../../../core/capabilities/domain-tools';

export const prepareEmailTool = tool(
  'Create an email draft with optional attachment references. The user reviews and sends it.',
  emailDraftSchema,
  prepareEmail,
);
