import { defineModule } from '../../app/module';
import { registerBuiltinSkill } from '../../core/capabilities/skills';
import { implement } from '../../core/protocol/contract';
import { registerSettingsSearch } from '../../modules/settings';
import { jcourseContract } from './contract';
import { jcourseSkill } from './main/agent';
import { connectJcourse, disconnectJcourse, hasJcourseKey } from './main/api';

export const jcourseModule = defineModule({
  id: 'jcourse',
  ipc: implement(jcourseContract, {
    configured: hasJcourseKey,
    connect: connectJcourse,
    disconnect: disconnectJcourse,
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
