import { defineModule } from '../../app/module';
import { registerBuiltinSkill, setGlobalSkillEnabled } from '../../core/capabilities/skills';
import { implement } from '../../core/protocol/contract';
import { jcourseContract } from './contract';
import { jcourseSkill } from './main/agent';
import { connectJcourse } from './main/api';

export const jcourseModule = defineModule({
  id: 'jcourse',
  ipc: implement(jcourseContract, {
    async connect(key) {
      await connectJcourse(key);
      await setGlobalSkillEnabled(jcourseSkill.name, true);
    },
  }),
  register() {
    registerBuiltinSkill(jcourseSkill);
  },
});
