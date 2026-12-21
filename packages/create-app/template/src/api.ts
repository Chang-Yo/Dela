// 在这个文件中查看全部 Dela API，悬停方法名即可查看参数和返回类型。
// 类型导入不会把浏览器代码打进后端，也不会把后端能力发送给页面。
import type { AppContext } from '@dela-agent/sdk';
import type { PageContext } from '@dela-agent/sdk/client';

// 页面与后端都可使用的能力。调用前要在 dela.app.json 声明相关权限。
function common(host: PageContext['host']) {
  return {
    app: host.app, // id, name, version, permissions
    capabilities: host.capabilities, // has
    permissions: host.permissions, // query, request
    storage: host.storage, // get, set, delete。只存非敏感数据。
    workspace: host.workspace, // pickFile, readFile, exportFile, exportFiles
    downloads: host.downloads, // list, start, cancel, reveal, folder, chooseFolder
    editor: host.editor, // openDocument
    workbench: host.workbench, // openView, link, openExternal
  } satisfies PageContext['host'];
}

export function pageApi(page: PageContext) {
  return {
    host: common(page.host),
    params: page.params, // 从链接或主导航打开时传入的数据
    backend: page.backend, // call, subscribe。返回的取消订阅函数应在页面卸载时调用。
    composer: page.composer, // append，向对话草稿追加内容
  } satisfies PageContext;
}

export function serverApi(ctx: AppContext) {
  return {
    ...common(ctx),
    signal: ctx.signal, // 应用停止时取消请求
    publish: ctx.publish, // 向页面发送事件
    invalidate: ctx.invalidate, // 通知宿主刷新应用提供的数据
    storage: ctx.storage, // get, set, delete, directory
    workspace: ctx.workspace, // 另有 exportBytes, exportPath, chooseDirectory
    editor: ctx.editor, // 另有 openFile
    projects: ctx.projects, // list, create, changed
    dialog: ctx.dialog, // confirm
    browser: ctx.browser, // open, request, hasCookies, clear
    media: ctx.media, // issue
    connections: ctx.connections, // list, request, call, disconnect
    secrets: ctx.secrets, // has, store, get, delete。凭据仅交给后端。
    agent: ctx.agent, // file, run, observe, cancel
    logger: ctx.logger, // event，只传事件代码
  } satisfies AppContext;
}
