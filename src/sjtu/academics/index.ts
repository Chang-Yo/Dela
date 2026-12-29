import { defineModule } from '../../app/module';
import { registerBuiltinMcp } from '../../core/capabilities/mcp';
import { academicsMcp } from './main/agent';

export const academicsModule = defineModule({
  id: 'academics',
  register() {
    registerBuiltinMcp(academicsMcp);
  },
});
