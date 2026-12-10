import { registerBuiltinTool } from '../../../../core/capabilities/tools';
import { readResourceTool } from '../read-resource';
import { copyFileToProjectTool } from './copy-file';
import { createEntryTool, removeEntryTool, updateEntryTool } from './entries';
import { listWorkspaceEntriesTool } from './list-entries';

export function registerWorkspaceTools(): void {
  const definitions = {
    list_workspace_entries: { label: '列出工作区', ...listWorkspaceEntriesTool },
    create_entry: { label: '创建文件或项目', ...createEntryTool },
    update_entry: { label: '移动或重命名', ...updateEntryTool },
    remove_entry: { label: '移除文件或项目', ...removeEntryTool },
    copy_file_to_project: { label: '复制资源到项目', ...copyFileToProjectTool },
    read_resource: {
      label: '读取资源',
      get description() {
        return readResourceTool.description;
      },
      schema: readResourceTool.schema,
      execute: readResourceTool.execute,
    },
  };
  for (const [name, definition] of Object.entries(definitions))
    registerBuiltinTool({
      name,
      ...definition,
      get description() {
        return definition.description;
      },
      domain: 'workspace',
      domainLabel: '工作区',
    });
}
