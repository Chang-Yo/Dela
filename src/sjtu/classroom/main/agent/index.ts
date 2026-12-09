import { stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { formatSegments, formatTranscript, getTranscript, listCourses, listVideos } from '../api';
import { safeFileName } from '../transcript';
import type { CommandDomain } from '../../../../core/capabilities/commands';
import skill from './skill/SKILL.md?raw';
import {
  limit,
  match,
  offset,
  page,
  query,
  tool,
} from '../../../../core/capabilities/domain-tools';

const id = z.number().int().positive();

const commands = {
  list_classroom_courses: tool(
    'List current-term classroom courses and return class IDs. Uses the campus login session.',
    z.object({ query, offset, limit }).strict(),
    async ({ query, offset, limit }) =>
      page(
        (await listCourses()).filter((course) => match(`${course.name} ${course.code}`, query)),
        offset,
        limit,
      ),
  ),
  list_classroom_videos: tool(
    'List recordings and their IDs for a class.',
    z.object({ courseId: id, offset, limit }).strict(),
    async ({ courseId, offset, limit }) => page(await listVideos(courseId), offset, limit),
  ),
  read_classroom_transcript: tool(
    'Read transcript paragraphs overlapping a range in seconds. Defaults to the first five minutes. To continue, pass nextOffset as offset with the same time range.',
    z
      .object({
        videoId: id,
        startSeconds: z.number().nonnegative().default(0),
        endSeconds: z.number().positive().optional(),
        offset,
        limit: z.number().int().min(1).max(12000).default(6000),
      })
      .strict(),
    async ({ videoId, startSeconds, endSeconds = startSeconds + 300, offset, limit }) => {
      if (endSeconds <= startSeconds)
        throw new Error('endSeconds must be greater than startSeconds.');
      const transcript = await getTranscript(videoId);
      const segments =
        transcript?.segments.filter(
          (segment) => segment.endMs > startSeconds * 1000 && segment.startMs < endSeconds * 1000,
        ) ?? [];
      const text = segments.length ? formatSegments(segments) : '';
      return {
        videoId,
        available: transcript !== null,
        startSeconds,
        endSeconds,
        text: text.slice(offset, offset + limit),
        totalCharacters: text.length,
        nextOffset: offset + limit < text.length ? offset + limit : null,
        nextStartSeconds: transcript?.segments.some((segment) => segment.endMs > endSeconds * 1000)
          ? endSeconds
          : null,
      };
    },
  ),
  download_classroom_transcripts: tool(
    'Save full transcripts as separate TXT files in an absolute local directory. Existing files are preserved.',
    z
      .object({ courseId: id, videoIds: z.array(id).min(1).max(100), directory: z.string().min(1) })
      .strict(),
    async ({ courseId, videoIds, directory }) => {
      if (!isAbsolute(directory)) throw new Error('Use an absolute local directory.');
      if (!(await stat(directory)).isDirectory())
        throw new Error('Destination is not a directory.');
      const course = (await listCourses()).find((course) => course.id === courseId);
      if (!course) throw new Error('Course not found. Use list_classroom_courses.');
      const videos = await listVideos(courseId);
      const selected = [...new Set(videoIds)].map((id) => {
        const video = videos.find((video) => video.id === id);
        if (!video) throw new Error(`Recording ${id} does not belong to this course.`);
        return video;
      });
      const results: Array<{
        videoId: number;
        status: 'saved' | 'unavailable' | 'failed';
        path?: string;
        error?: string;
      }> = [];
      for (const video of selected) {
        try {
          const transcript = await getTranscript(video.id);
          if (!transcript) {
            results.push({ videoId: video.id, status: 'unavailable' });
            continue;
          }
          const title = `${course.name} · ${video.start} · 第 ${video.period || '?'} 节`;
          const name = safeFileName(`${course.name}-${video.start}`);
          const path = join(directory, `${name}-${video.id}.txt`);
          await writeFile(path, formatTranscript(transcript, title), {
            encoding: 'utf8',
            flag: 'wx',
          });
          results.push({ videoId: video.id, status: 'saved', path });
        } catch (error) {
          results.push({
            videoId: video.id,
            status: 'failed',
            error: error instanceof Error ? error.message : 'Transcript save failed.',
          });
        }
      }
      return { courseId, results };
    },
  ),
};

export const classroomDomain = {
  name: 'classroom',
  description: 'Read and download classroom video transcripts.',
  skill: {
    name: 'classroom',
    settingsDescription: '交大课堂录像：查询课程节次，按时间范围读取语音识别文稿，批量保存完整文稿',
    files: [{ path: 'SKILL.md', content: skill }],
  },
  commands,
} satisfies CommandDomain;
