import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen } from 'lucide-react';
import { defineView } from '../../../app/module';
import { createClient } from '../../../core/protocol/contract';
import { TokenStep } from '../../../modules/onboarding/view';
import { CredentialDialog, CredentialRow, DisconnectButton } from '../../../modules/settings/view';
import { Button } from '../../../ui/button';
import { jcourseContract } from '../contract';

const jcourseClient = createClient(jcourseContract, window.dela?.bridge);
const keyUrl = 'https://course.sjtu.plus/api-key';

function JCourseCredential() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const { data: configured, isError } = useQuery({
    queryKey: ['jcourse', 'configured'],
    queryFn: () => jcourseClient.configured(),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['jcourse', 'configured'] });
    void queryClient.invalidateQueries({ queryKey: ['capabilities', 'skills'] });
  };
  return (
    <CredentialRow
      connected={Boolean(configured)}
      icon={BookOpen}
      name="选课社区"
      settingId="jcourse"
      status={isError ? '读取失败' : configured ? '已保存 API Key' : '未配置 API Key'}
    >
      <Button onClick={() => setEditing(true)} size="sm" variant="secondary">
        {configured ? '更换 API Key' : '填写 API Key'}
      </Button>
      {configured && (
        <DisconnectButton
          title="断开选课社区连接？"
          description="移除本机的 API Key，仍可通过校园登录查询教务网课程。要彻底撤销密钥，请前往选课社区网站。"
          onDisconnect={() => jcourseClient.disconnect().finally(refresh)}
        />
      )}
      {editing && (
        <CredentialDialog
          title={configured ? '更换选课社区 API Key' : '连接选课社区'}
          label="API Key"
          description={
            configured
              ? '新密钥验证通过后才会替换本机保存的密钥。'
              : '连接后，「课程与选课」技能可以查询社区评价，也能以你的身份投票和发布评价。'
          }
          url={keyUrl}
          onSave={(key) => jcourseClient.connect(key).finally(refresh)}
          onClose={() => setEditing(false)}
        />
      )}
    </CredentialRow>
  );
}

function JCourseOnboardingStep({ onDone }: { onDone: () => void }) {
  return (
    <TokenStep
      title="连接选课社区"
      description="让 Agent 查课程、对比任课老师、总结评价。开启后，Agent 也能以你的身份投票和发布评价。"
      label="选课社区 API Key"
      tokenName="API Key"
      url={keyUrl}
      instructions="点击「新建 API Key」，密钥只显示一次，请立即复制。"
      save={jcourseClient.connect}
      onDone={onDone}
    />
  );
}

export const jcourseView = defineView({
  pages: {},
  settings: { credentials: JCourseCredential },
  onboarding: {
    component: JCourseOnboardingStep,
    position: 'after-document',
    footer: 'API Key 加密保存在本机',
    since: 2,
  },
});
