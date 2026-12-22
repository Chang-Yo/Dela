// 首启引导：条款接受与向导完成状态存在主进程，向导步骤由各模块视图定义登记。
import { defineModule } from '../../../../../host/module';
import { implement } from '@dela-agent/platform/contract';
import { hasConsented, readSetting, writeSetting } from '../settings';
import { onboardingContract } from './contract';
import { installMagpiePlugin, magpiePluginStatus } from './main/magpie';

const completedKey = 'onboarding-completed';

export const onboardingModule = defineModule({
  id: 'onboarding',
  ipc: implement(onboardingContract, {
    state: () => ({
      consented: hasConsented(),
      completedVersion: Number(readSetting(completedKey)) || 0,
    }),
    complete: (version) => writeSetting(completedKey, String(version)),
    installMagpiePlugin,
    magpiePluginStatus,
  }),
});
