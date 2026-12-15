import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { writeCredential } from '../../../../../core/data/credentials';
import { connectJcourse } from '../../api';
import { jcourseCommands } from '../skill/scripts/commands';

vi.mock('../../../../../core/data/credentials', () => ({
  readCredential: (name: string) => (name === 'jcourse-key' ? 'test-key' : null),
  writeCredential: vi.fn(),
}));

const request = vi.fn<typeof fetch>();
beforeEach(() => {
  request.mockReset().mockImplementation(async () => Response.json({ message: 'ok' }));
  vi.stubGlobal('fetch', request);
});
afterEach(() => vi.unstubAllGlobals());

it('验证新 Key 失败时不覆盖旧凭据或回显服务端内容', async () => {
  request.mockResolvedValueOnce(new Response('candidate-key', { status: 401 }));
  await expect(connectJcourse('candidate-key')).rejects.toMatchObject({
    message: expect.not.stringContaining('candidate-key'),
  });
  expect(request.mock.calls[0]?.[1]?.headers).toMatchObject({
    Authorization: 'Bearer candidate-key',
  });
  request.mockResolvedValueOnce(Response.json(null));
  await expect(connectJcourse('candidate-key')).rejects.toThrow();
  expect(writeCredential).not.toHaveBeenCalled();
});

it('手动登记接口不可用时提示使用官网同步，避免误报成功', async () => {
  request.mockResolvedValueOnce(new Response(null, { status: 404 }));
  const input = { course_id: 1, semester: '2025-2026-1', confirmed: true };
  await expect(jcourseCommands.add_enrollment.execute(input)).rejects.toThrow(
    'course.sjtu.plus/course/mine',
  );
});

it('查询参数按社区约定编码，密钥只随请求头发往选课社区', async () => {
  await jcourseCommands.courses.execute({
    q: '数据结构 & 算法',
    categories: ['CORE', 'ELECTIVE'],
    has_review: false,
  });
  const [address, options] = request.mock.calls[0]!;
  const url = new URL(String(address));
  expect(url.origin + url.pathname).toBe('https://course.sjtu.plus/api/course/');
  expect([...url.searchParams]).toEqual([
    ['q', '数据结构 & 算法'],
    ['categories', 'CORE'],
    ['categories', 'ELECTIVE'],
    ['has_review', '0'],
  ]);
  expect(options).toMatchObject({
    headers: { Authorization: 'Bearer test-key' },
    redirect: 'error',
  });
});

const review = { rating: 4, content: '课程评价', semester: '2025-2026-1', score: 'A' };
it.each([
  ['set_notification', { course_id: 1, level: 2 }, 'POST', 'course/1/notification', { level: 2 }],
  ['create_review', { course_id: 1, ...review }, 'POST', 'review/', { course_id: 1, ...review }],
  ['update_review', { review_id: 2, ...review }, 'PUT', 'review/2', review],
  ['delete_review', { review_id: 2 }, 'DELETE', 'review/2', undefined],
  ['vote', { review_id: 2, vote_type: -1 }, 'POST', 'review/2/vote', { vote_type: -1 }],
  [
    'add_enrollment',
    { course_id: 1, semester: review.semester },
    'POST',
    'course/1/enrollment',
    { semester: review.semester },
  ],
  ['delete_enrollment', { enrollment_id: 3 }, 'DELETE', 'course/enrollment/3', undefined],
] as const)('%s 需要确认且只提交对应的字段', async (name, input, method, path, body) => {
  const command = jcourseCommands[name];
  expect(() => command.execute(input)).toThrow();
  expect(request).not.toHaveBeenCalled();
  await command.execute({ ...input, confirmed: true });
  expect(request).toHaveBeenCalledTimes(1);
  const [address, options] = request.mock.calls[0]!;
  expect(String(address)).toBe(`https://course.sjtu.plus/api/${path}`);
  expect(options?.method).toBe(method);
  expect(options?.body && JSON.parse(String(options.body))).toEqual(body);
});

it('queries official sections with campus credentials only and hides staff numbers', async () => {
  request.mockResolvedValueOnce(
    Response.json({
      totalResult: 40,
      totalPage: 2,
      items: [
        {
          kcdm: 'CS01',
          kcmc: '模拟课',
          xkrs: 0,
          rkjs: '12345|教师',
          jsxx: 'private',
          kcap: '周四<br>教室',
        },
      ],
    }),
  );
  const result = await jcourseCommands.offerings.execute({
    course: '模拟课',
    semester: '2024-2025-2',
    generalEducation: false,
  });
  expect(result).toMatchObject({
    nextPage: 2,
    items: [{ teacher: '教师', enrolled: 0, schedule: '周四\n教室' }],
  });
  expect(JSON.stringify(result)).not.toMatch(/12345|private/);
  const [url, init] = request.mock.calls[0]!;
  expect(new URL(String(url)).origin).toBe('https://i.sjtu.edu.cn');
  expect(new Headers(init?.headers).has('Authorization')).toBe(false);
  expect(Object.fromEntries(new URLSearchParams(String(init?.body)))).toMatchObject({
    xnm: '2024',
    xqm: '12',
    kcdm: '模拟课',
    sftsk: '否',
  });
});

it('reads chapter and book rows even when the syllabus grid reports zero total', async () => {
  request
    .mockResolvedValueOnce(
      new Response(
        '<input id="xnm" value="2026"><input id="xqm" value="3"><input id="kch_id" value="private"><input id="kcmc_cx" value="模拟课"><input id="khfs" value="&lt;p&gt;考试 60%&lt;/p&gt;">',
      ),
    )
    .mockResolvedValueOnce(
      Response.json({
        totalResult: 0,
        items: [{ zj: '一', jxnr: '<b>导论</b><script>private</script>' }],
      }),
    )
    .mockResolvedValueOnce(Response.json({ items: [{ jcmc: '课本', jczz: '作者' }] }));
  const result = await jcourseCommands.syllabus.execute({ syllabusId: 'syllabus-1' });
  expect(result).toMatchObject({
    assessment: '考试 60%',
    chapters: [{ chapter: '一', content: '导论' }],
    textbooks: [{ title: '课本', authors: '作者' }],
  });
  expect(JSON.stringify(result)).not.toContain('private');
  expect(() => jcourseCommands.syllabus.execute({ syllabusId: 'https://example.com' })).toThrow();
});
