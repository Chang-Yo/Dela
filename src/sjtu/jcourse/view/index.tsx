import { defineView } from '../../../app/module';
import { createClient } from '../../../core/protocol/contract';
import { TokenStep } from '../../../modules/onboarding/view';
import { jcourseContract } from '../contract';

const jcourseClient = createClient(jcourseContract, window.dela?.bridge);

function JCourseOnboardingStep({ onDone }: { onDone: () => void }) {
  return (
    <TokenStep
      title="连接选课社区"
      description="让 Agent 查课程、对比任课老师、总结评价。开启后，Agent 也能以你的身份投票和发布评价。"
      label="选课社区 API Key"
      tokenName="API Key"
      url="https://course.sjtu.plus/api-key"
      instructions="点击「新建 API Key」，密钥只显示一次，请立即复制。"
      save={jcourseClient.connect}
      onDone={onDone}
    />
  );
}

export const jcourseView = defineView({
  pages: {},
  onboarding: {
    component: JCourseOnboardingStep,
    position: 'after-document',
    footer: 'API Key 加密保存在本机',
    since: 2,
  },
});
