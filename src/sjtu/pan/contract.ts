import { z } from 'zod';
import { defineContract } from '../../core/protocol/contract';

export interface PanState {
  busy: boolean;
  message: string;
  confirmation: PanUploadConfirmation | null;
  result: PanResult | null;
}

export interface PanUploadConfirmation {
  id: string;
  name: string;
  path: string;
}

export interface PanResult {
  uploaded: number;
  downloaded: number;
  imported: number;
  skipped: number;
  issues: string[];
  cancelled: boolean;
}

/** 上传范围的排除清单，默认路径用不到，挂在弹窗的信息图标里。 */
export const panExclusions =
  '跳过 .git、node_modules、构建缓存、.env、私钥和符号链接；聊天记录与应用设置不上传。';

export const panSecretWarning = '规则认不出文件正文里的秘密，请先检查项目内容。';

export const panContract = defineContract(
  'pan',
  {
    state: { input: z.undefined(), output: z.custom<PanState>() },
    upload: { input: z.uuid(), output: z.custom<PanResult>() },
    pull: { input: z.uuid(), output: z.custom<PanResult>() },
    fetch: { input: z.undefined(), output: z.custom<PanResult>() },
    cancel: { input: z.undefined(), output: z.void() },
    confirmUpload: {
      input: z.object({ confirmationId: z.uuid(), accept: z.boolean() }),
      output: z.void(),
    },
    dismissResult: { input: z.undefined(), output: z.void() },
    autoPull: { input: z.undefined(), output: z.boolean() },
    setAutoPull: { input: z.boolean(), output: z.boolean() },
    autoFetch: { input: z.undefined(), output: z.custom<PanResult | null>() },
  },
  { state: z.custom<PanState>() },
);
