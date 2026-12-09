import { entry, localExportDirectory } from '../../../modules/workspace';
import { exportShuiyuanTopicToDirectory } from './export';

export async function exportShuiyuanTopic(topicId: number, parentId: string | null) {
  const path = await exportShuiyuanTopicToDirectory(topicId, localExportDirectory(parentId));
  return { ...entry(path), parentId };
}
