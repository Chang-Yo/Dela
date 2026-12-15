import { defineModule } from '../../app/module';
import { registerBuiltinSkill, setGlobalSkillEnabled } from '../../core/capabilities/skills';
import { implement } from '../../core/protocol/contract';
import { registerSettingsSearch } from '../../modules/settings';
import { jcourseContract } from './contract';
import { jcourseSkill } from './main/agent';
import { connectJcourse, disconnectJcourse, hasJcourseKey } from './main/api';

export const jcourseModule = defineModule({
  id: 'jcourse',
  ipc: implement(jcourseContract, {
    configured: hasJcourseKey,
    async connect(key) {
      const replacing = hasJcourseKey();
      await connectJcourse(key);
      if (!replacing) await setGlobalSkillEnabled(jcourseSkill.name, true);
    },
    async disconnect() {
      disconnectJcourse();
      await setGlobalSkillEnabled(jcourseSkill.name, false);
    },
  }),
  register() {
    registerSettingsSearch({
      id: 'jcourse',
      section: 'connections',
      title: '选课社区 API Key',
      keywords: ['选课', '社区', 'jcourse', 'api key', '密钥', '连接', '更换', '断开'],
    });
    registerBuiltinSkill(jcourseSkill);
  },
});
