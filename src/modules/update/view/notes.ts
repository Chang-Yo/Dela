import changelog from '../../../../CHANGELOG.md?raw';
import mentions from '../../../../assets/release-notes/mentions.webm';
import mentionsPoster from '../../../../assets/release-notes/mentions.webp';
import sidechat from '../../../../assets/release-notes/sidechat.webm';
import sidechatPoster from '../../../../assets/release-notes/sidechat.webp';
import browser from '../../../../assets/release-notes/browser.webm';
import browserPoster from '../../../../assets/release-notes/browser.webp';
import wallpaper from '../../../../assets/release-notes/wallpaper.webm';
import wallpaperPoster from '../../../../assets/release-notes/wallpaper.webp';
import openWith from '../../../../assets/release-notes/open-with.webm';
import openWithPoster from '../../../../assets/release-notes/open-with.webp';
import customFonts from '../../../../assets/release-notes/custom-fonts.webm';
import customFontsPoster from '../../../../assets/release-notes/custom-fonts.webp';
import chatFileLinks from '../../../../assets/release-notes/chat-file-links.webm';
import chatFileLinksPoster from '../../../../assets/release-notes/chat-file-links.webp';
import chatHistory from '../../../../assets/release-notes/chat-history.webm';
import chatHistoryPoster from '../../../../assets/release-notes/chat-history.webp';
import documentFind from '../../../../assets/release-notes/document-find.webm';
import documentFindPoster from '../../../../assets/release-notes/document-find.webp';
import openLocalFile from '../../../../assets/release-notes/open-local-file.webm';
import openLocalFilePoster from '../../../../assets/release-notes/open-local-file.webp';
import feedback from '../../../../assets/release-notes/feedback.webm';
import feedbackPoster from '../../../../assets/release-notes/feedback.webp';
import codeCompletion from '../../../../assets/release-notes/code-completion.webm';
import codeCompletionPoster from '../../../../assets/release-notes/code-completion.webp';
import markdownTasks from '../../../../assets/release-notes/markdown-tasks.webm';
import markdownTasksPoster from '../../../../assets/release-notes/markdown-tasks.webp';
import jcourse from '../../../../assets/release-notes/jcourse.webm';
import jcoursePoster from '../../../../assets/release-notes/jcourse.webp';
import tabLock from '../../../../assets/release-notes/tab-lock.webm';
import tabLockPoster from '../../../../assets/release-notes/tab-lock.webp';
import chatTitle from '../../../../assets/release-notes/chat-title.webm';
import chatTitlePoster from '../../../../assets/release-notes/chat-title.webp';

export interface ReleaseNote {
  version: string;
  date: string;
  items: string[];
}

const lastSeenKey = 'dela.release-notes.last-seen';

export interface Highlight {
  afterVersion: string;
  title: string;
  description: string;
  image: string;
  video?: string;
}

// 新介绍放在最前。afterVersion 填上一个已发布的版本，发版时无需提前猜测新版本号。
export const highlights: readonly Highlight[] = [
  {
    afterVersion: '3.7.1',
    video: mentions,
    image: mentionsPoster,
    title: '用 @ 引用多种资料',
    description:
      '在输入框键入 @，按来源查找文件、同项目会话、内置浏览器中的网页、技能和 MCP 服务。选中一项后，再输入 @ 就能继续添加。',
  },
  {
    afterVersion: '3.7.1',
    video: sidechat,
    image: sidechatPoster,
    title: '从「对话资料」重开旁问',
    description:
      '点击主对话右上角的「对话资料」，可查看引用的资料和后台任务。旁问随主对话保存，关闭标签后，点列表里的问题就能接着聊。',
  },
  {
    afterVersion: '3.6.0',
    video: browser,
    image: browserPoster,
    title: '在内置浏览器中边看边问',
    description:
      '点击对话中的链接，选择「内置浏览器」。用地址栏旁的「选取网页元素」选中题目，点击「✓」添加到对话，再让 AI 读取网页上的测量记录。',
  },
  {
    afterVersion: '3.6.0',
    video: wallpaper,
    image: wallpaperPoster,
    title: '切换内置壁纸',
    description:
      '在「设置 → 外观 → 壁纸」中选择晨曦、潮汐、林间或暮色。也可以点击「自定义」使用本地图片，切换后再点缩略图就能恢复。',
  },
  {
    afterVersion: '3.5.2',
    video: openWith,
    image: openWithPoster,
    title: '右键用 Dela 打开文件和文件夹',
    description:
      '在 Windows 安装版的「设置 → 通用 → 系统集成」中开启「在 Dela 中打开」。右键点击文件或文件夹，选择同名菜单即可打开文件或进入项目。找不到时，先点「显示更多选项」。',
  },
  {
    afterVersion: '3.5.0',
    video: customFonts,
    image: customFontsPoster,
    title: '自定义回复和代码字体',
    description:
      '在「设置 → 外观 → 字体与编辑器」中，分别输入本机已安装的字体名，预览回复和代码的效果。编辑器字号可单独调整，清空字体名即可恢复默认。',
  },
  {
    afterVersion: '3.5.0',
    video: chatFileLinks,
    image: chatFileLinksPoster,
    title: '从对话跳到文件中的指定行',
    description:
      '点击回复里的 search.cpp:37，即可打开 search.cpp 并跳到第 37 行。把鼠标停在文件链接上可以查看路径。',
  },
  {
    afterVersion: '3.4.7',
    video: chatHistory,
    image: chatHistoryPoster,
    title: '跳回之前的提问',
    description: '悬停在主对话左侧的刻度上预览问答，点击即可跳转。看不到刻度时，试着拉宽分栏。',
  },
  {
    afterVersion: '3.4.7',
    video: documentFind,
    image: documentFindPoster,
    title: '在文件中查找',
    description:
      '点击文件右上角的放大镜，输入关键词。按 Enter 跳到下一处，按 Shift + Enter 回到上一处。',
  },
  {
    afterVersion: '3.4.7',
    video: openLocalFile,
    image: openLocalFilePoster,
    title: '拖入本地文件编辑',
    description:
      '把桌面上的 Markdown 文件拖到工作台标签栏，看到「打开原件」后松手。点击「切换到代码」即可编辑，改动会自动保存到原文件。',
  },
  {
    afterVersion: '3.4.4',
    video: feedback,
    image: feedbackPoster,
    title: '提交反馈建议',
    description:
      '展开侧栏，将鼠标移到左下角「设置」，点击「反馈建议」即可提交。再次打开「反馈建议」，点击左下角「反馈记录」查看处理进度。',
  },
  {
    afterVersion: '3.4.3',
    video: codeCompletion,
    image: codeCompletionPoster,
    title: '代码自动补全',
    description:
      '输入名称的开头，用上下方向键选择建议，按 Tab 补全。建议来自当前语言的扩展或文件中已有的名称。',
  },
  {
    afterVersion: '3.4.3',
    video: markdownTasks,
    image: markdownTasksPoster,
    title: '在 Markdown 预览中勾选任务',
    description:
      '预览 Markdown 文件时，点击任务前的复选框即可勾选或取消勾选。改动会自动保存到原文件。',
  },
  {
    afterVersion: '3.4.2',
    video: jcourse,
    image: jcoursePoster,
    title: '接入选课社区',
    description:
      '在引导页验证选课社区 API Key 后，可让 Dela 查询课程、比较不同教师的课程评价，也可在对话中关注课程、发布评价和投票。',
  },
  {
    afterVersion: '3.4.2',
    video: tabLock,
    image: tabLockPoster,
    title: '锁定工作台标签组',
    description:
      '在右上角的「…」菜单中锁定标签组后，新标签会在其他组打开。锁定状态随项目布局保存。',
  },
  {
    afterVersion: '3.4.2',
    video: chatTitle,
    image: chatTitlePoster,
    title: '自动生成会话标题',
    description: '发送首条文字消息后，Dela 会额外调用一次当前模型生成会话标题。支持手动改名。',
  },
];

const maxHighlights = 3;
const replay = import.meta.env.DEV && import.meta.env.VITE_REPLAY_RELEASE_NOTES === '1';

export function parseReleaseNotes(markdown: string, preview = false): ReleaseNote[] {
  const notes: ReleaseNote[] = [];
  for (const section of markdown.split(/^## /m).slice(1)) {
    const heading = /^(\d+\.\d+\.\d+)\s*-\s*(\S+)/.exec(section);
    if (!heading && !(preview && section.trimStart().startsWith('Unreleased'))) continue;
    const items = section
      .split('\n')
      .filter((line) => line.startsWith('- '))
      .map((line) => line.slice(2).trim());
    if (items.length)
      notes.push({ version: heading?.[1] ?? '未发布', date: heading?.[2] ?? '', items });
  }
  return notes;
}

function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return (left[i] ?? 0) - (right[i] ?? 0);
  return 0;
}

export function notesBetween(
  notes: ReleaseNote[],
  lastSeen: string,
  current: string,
): ReleaseNote[] {
  return notes
    .filter(
      (note) =>
        compareVersions(note.version, lastSeen) > 0 && compareVersions(note.version, current) <= 0,
    )
    .sort((a, b) => compareVersions(b.version, a.version));
}

export function takePendingReleaseNotes(current: string) {
  if (replay) {
    return {
      notes: parseReleaseNotes(changelog, true).slice(0, 2),
      highlights: highlights.slice(0, maxHighlights),
    };
  }
  const lastSeen = localStorage.getItem(lastSeenKey);
  if (lastSeen !== null && compareVersions(lastSeen, current) >= 0) return null;
  localStorage.setItem(lastSeenKey, current);
  if (lastSeen === null) return null;
  const notes = notesBetween(parseReleaseNotes(changelog), lastSeen, current);
  if (!notes.length) return null;
  return {
    notes,
    highlights: highlights
      .filter(
        ({ afterVersion }) =>
          compareVersions(lastSeen, afterVersion) <= 0 &&
          compareVersions(afterVersion, current) < 0,
      )
      .slice(0, maxHighlights),
  };
}
