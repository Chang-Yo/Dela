// 文档模块：主进程提供 Office 类型识别，view/ 负责显示、编辑与草稿生命周期。
import { defineModule } from '../../app/module';

export { classifyOfficeFile, officeZipMime } from './main/parse';

export const documentModule = defineModule({ id: 'document' });
