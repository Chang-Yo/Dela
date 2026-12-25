import { z } from 'zod';
import { defineContract } from '../../core/protocol/contract';

export interface VideoCourse {
  id: number;
  code: string;
  name: string;
  /** 旁听课程（老师在 Canvas 里批准加入的申请，只在资源门户可见）；选课课程没有该标记。 */
  audited?: boolean;
}
export interface VideoCourseList {
  courses: VideoCourse[];
  warning?: string;
}
export interface ClassroomVideo {
  id: number;
  start: string;
  end: string;
  room: string;
  period: string;
  /** 由对应的旁听课程带出；画面/文稿/下载请求原样传回，main 据此选择接口族。 */
  audited?: boolean;
  portal?: z.infer<typeof portal>;
}
export interface TranscriptSegment {
  startMs: number;
  endMs: number;
  text: string;
}
export interface VideoTranscript {
  videoId: number;
  segments: TranscriptSegment[];
}
export interface VideoStream {
  view: number;
  duration: number;
  /** dela-resource 播放代理地址（token 在本次应用运行期间有效），界面只作 video.src 使用。 */
  playbackUrl: string;
}
export interface VideoDownload {
  id: string;
  name: string;
  received: number;
  total: number;
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted';
}

const id = z.number().int().positive();
const audited = z.boolean().optional();
const portal = z.object({ resourceId: id, resVideoId: id.optional() }).optional();
const downloads = z.custom<VideoDownload[]>();

export const classroomContract = defineContract(
  'classroom',
  {
    /** 已连接 Canvas 时直接登录，否则在独立窗口登录交大视频。 */
    connect: {
      input: z.undefined(),
      output: z.custom<{ ok: true } | { ok: false; error: string }>(),
    },
    courses: { input: z.undefined(), output: z.custom<VideoCourseList>() },
    videos: {
      input: z.object({ courseId: id, audited }),
      output: z.custom<ClassroomVideo[]>(),
    },
    streams: {
      input: z.object({ videoId: id, audited }),
      output: z.custom<VideoStream[]>(),
    },
    transcript: {
      input: z.object({ videoId: id, audited, portal }),
      output: z.custom<VideoTranscript | null>(),
    },
    exportTranscript: {
      input: z.object({ videoId: id, title: z.string().trim().min(1).max(200), audited, portal }),
      output: z.custom<{ saved: boolean }>(),
    },
    download: {
      input: z.object({ videoId: id, view: id, name: z.string().max(200), audited }),
      output: z.void(),
    },
    downloads: { input: z.undefined(), output: downloads },
    cancelDownload: { input: z.string(), output: z.void() },
    revealDownload: { input: z.string(), output: z.void() },
    /** 课堂录像的默认保存位置；空串表示未设置。 */
    downloadDirectory: { input: z.undefined(), output: z.string() },
    /** 选择默认保存位置；取消时返回当前值。 */
    chooseDownloadDirectory: { input: z.undefined(), output: z.string() },
  },
  {
    downloads,
    /** 某个下载完成或中断时推送一次，用于提示。 */
    downloadEnded: z.custom<VideoDownload>(),
  },
);

declare module '../../app/module' {
  interface NavTargets {
    classroom: {};
  }
}
