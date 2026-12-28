import { emit, hostPorts } from '../../../core/ports';
import { shuiyuanContract, shuiyuanTopicFromUrl } from '../contract';
import { getShuiyuanState } from './api';

/** 绑定后在水源阅读主题，未绑定时交给用户选择的浏览器。 */
export function openShuiyuanLinkInApp(url: string): boolean {
  const topic = shuiyuanTopicFromUrl(url);
  if (!topic || !getShuiyuanState().connected || !hostPorts().workspaceClient()) return false;
  emit(shuiyuanContract, 'openTopic', topic);
  return true;
}
