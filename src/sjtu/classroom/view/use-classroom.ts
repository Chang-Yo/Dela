import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createClient, errorMessage } from '../../../core/protocol/contract';
import { showToast } from '../../../ui/toast';
import { campusSessionKey } from '../../campus/view';
import { classroomContract, type ClassroomVideo, type VideoCourse } from '../contract';
import { useClassroom } from './store';

export const classroomClient = createClient(classroomContract, window.dela?.bridge);
const classroomKey = [...campusSessionKey, 'classroom'];

/** 读取失败时提示原因；已有课程时页面保留旧列表，没有时退回登录卡。 */
export function useCourses() {
  return useQuery({
    queryKey: [...classroomKey, 'courses'],
    queryFn: async () => {
      try {
        const { courses, warning } = await classroomClient.courses();
        if (warning)
          showToast({ variant: 'warning', title: warning, description: '请稍后刷新课程重试' });
        return courses;
      } catch (error) {
        showToast({ variant: 'error', title: '课程加载失败', description: errorMessage(error) });
        throw error;
      }
    },
  });
}

// 录像、画面与文稿在本次运行内不变，重新登录时一起重读；旁听与选课走不同接口族，键里分开缓存。
function useVideos(course: VideoCourse | undefined) {
  return useQuery({
    queryKey: [...classroomKey, 'videos', course?.id, course?.audited === true],
    queryFn: () => classroomClient.videos({ courseId: course!.id, audited: course!.audited }),
    enabled: course !== undefined,
    staleTime: Infinity,
  });
}

export function useStreams(video: ClassroomVideo) {
  return useQuery({
    queryKey: [...classroomKey, 'streams', video.id, video.audited === true],
    queryFn: () => classroomClient.streams({ videoId: video.id, audited: video.audited }),
    staleTime: Infinity,
  });
}

export function useTranscript(video: ClassroomVideo) {
  return useQuery({
    queryKey: [...classroomKey, 'transcript', video.id, video.audited === true, video.portal],
    queryFn: () =>
      classroomClient.transcript({
        videoId: video.id,
        audited: video.audited,
        portal: video.portal,
      }),
    staleTime: Infinity,
  });
}

export function useDownloads() {
  return useQuery({
    queryKey: ['classroom', 'downloads'],
    queryFn: () => classroomClient.downloads(),
  });
}

export function useSelection() {
  const courses = useCourses().data ?? [];
  const courseId = useClassroom((state) => state.courseId);
  const videoId = useClassroom((state) => state.videoId);
  const course = courses.find((course) => course.id === courseId) ?? courses[0];
  const videos = useVideos(course);
  return { course, videos, video: videos.data?.find((video) => video.id === videoId) };
}

export function useConnect() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const result = await classroomClient.connect();
      if (!result.ok) throw new Error(result.error);
    },
    // 不等重读：登录窗口关闭后按钮即从「等待登录」转为「正在获取视频列表」。
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: classroomKey }),
    onError: (error) =>
      showToast({ variant: 'error', title: '登录未完成', description: errorMessage(error) }),
  });
}
