import { capabilitiesClient } from '../../../chat/view';
import { TokenStep } from '../token-step';

export function DocumentStep({ onDone }: { onDone: () => void }) {
  return (
    <TokenStep
      title="连接 MinerU"
      label="MinerU Token"
      description="MinerU 能够为 Agent 提供高精度的文档解析功能（pdf, pptx, docx, xlsx 等），支持识别复杂数学公式，混合图文排版。使用该服务时文档会上传至 MinerU 服务器。"
      tokenName="Token"
      url="https://mineru.net/apiManage/token"
      instructions="在「API Token」页点击创建，复制生成的 Token。"
      save={capabilitiesClient.saveDocumentToken}
      onDone={onDone}
    />
  );
}
