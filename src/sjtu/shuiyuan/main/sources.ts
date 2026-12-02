export { shuiyuanTopicUrl } from './api';
import type { ShuiyuanPost } from '../contract';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function shuiyuanPostsHtml(
  posts: readonly Pick<
    ShuiyuanPost,
    'username' | 'postNumber' | 'createdAt' | 'replyToPostNumber' | 'cooked'
  >[],
): string {
  return posts
    .map((post) => {
      const head = [
        `第 ${post.postNumber} 楼`,
        escapeHtml(post.createdAt.slice(0, 10)),
        ...(post.replyToPostNumber ? [`回复第 ${post.replyToPostNumber} 楼`] : []),
      ].join(' · ');
      return `<section class="dela-post"><header class="dela-post-head"><b>${escapeHtml(
        post.username,
      )}</b><span>· ${head}</span></header>${post.cooked}</section>`;
    })
    .join('\n');
}
