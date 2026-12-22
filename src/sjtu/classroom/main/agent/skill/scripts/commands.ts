import { stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import {
  formatSegments,
  formatTranscript,
  getTranscript,
  listCourses,
  listVideos,
} from '../../../api';
import { safeFileName } from '../../../transcript';
import {
  limit,
  match,
  offset,
  page,
  query,
  tool,
} from '../../../../../../core/capabilities/domain-tools';

const id = z.number().int().positive();

export const classroomCommands = {
  list_classroom_courses: tool(
    'List current-term classroom courses and return class IDs. Uses the campus login session. Audited (旁听) courses are included and marked audited: true.',
    z.object({ query, offset, limit }).strict(),
    async ({ query, offset, limit }) => {
      const { courses, warning } = await listCourses();
      const matches = courses.filter((course) => match(`${course.name} ${course.code}`, query));
      return { ...page(matches, offset, limit), warning };
    },
  ),
  list_classroom_videos: tool(
    'List recordings and their IDs for a class. Pass audited: true for a course returned with audited: true.',
    z.object({ courseId: id, audited: z.boolean().optional(), offset, limit }).strict(),
    async ({ courseId, audited, offset, limit }) =>
      page(await listVideos(courseId, audited ?? false), offset, limit),
  ),
  read_classroom_transcript: tool(
    'Read transcript paragraphs overlapping a range in seconds. Defaults to the first five minutes. To continue, pass nextOffset as offset with the same time range. For audited courses pass audited: true and the recording’s portal object.',
    z
      .object({
        videoId: id,
        audited: z.boolean().optional(),
        portal: z.object({ resourceId: id, resVideoId: id.optional() }).optional(),
        startSeconds: z.number().nonnegative().default(0),
        endSeconds: z.number().positive().optional(),
        offset,
        limit: z.number().int().min(1).max(12000).default(6000),
      })
      .strict(),
    async ({
      videoId,
      audited,
      portal,
      startSeconds,
      endSeconds = startSeconds + 300,
      offset,
      limit,
    }) => {
      if (endSeconds <= startSeconds)
        throw new Error('endSeconds must be greater than startSeconds.');
      const transcript = await getTranscript(videoId, audited ?? false, portal);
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
    'Save full transcripts as separate TXT files in an absolute local directory. Existing files are preserved. Pass audited: true for audited courses.',
    z
      .object({
        courseId: id,
        audited: z.boolean().optional(),
        videoIds: z.array(id).min(1).max(100),
        directory: z.string().min(1),
      })
      .strict(),
    async ({ courseId, audited, videoIds, directory }) => {
      if (!isAbsolute(directory)) throw new Error('Use an absolute local directory.');
      if (!(await stat(directory)).isDirectory())
        throw new Error('Destination is not a directory.');
      const { courses, warning } = await listCourses();
      const course = courses.find((course) => course.id === courseId);
      if (!course) throw new Error(warning ?? 'Course not found. Use list_classroom_courses.');
      const videos = await listVideos(courseId, audited ?? false);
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
          const transcript = await getTranscript(video.id, audited ?? false, video.portal);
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
