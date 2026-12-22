import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => ({
  replies: [] as unknown[],
  repliesByPath: new Map<string, unknown[]>(),
  urls: [] as string[],
  bodies: [] as unknown[],
  statuses: [] as number[],
  headers: [] as Array<Record<string, string>>,
}));
vi.mock('electron', () => ({
  net: {
    request: ({ url }: { url: string }) => {
      server.urls.push(url);
      const index = server.headers.push({}) - 1;
      const request = new EventEmitter() as EventEmitter & {
        end(body?: string): void;
        abort(): void;
        setHeader(name: string, value: string): void;
      };
      request.abort = () => {};
      request.setHeader = (name: string, value: string) => {
        (server.headers[index] ??= {})[name] = value;
      };
      request.end = (body) => {
        server.bodies.push(body ? JSON.parse(body) : null);
        queueMicrotask(() => {
          const response = Object.assign(new EventEmitter(), {
            statusCode: server.statuses.shift() ?? 200,
          });
          request.emit('response', response);
          const replies = server.repliesByPath.get(new URL(url).pathname) ?? server.replies;
          response.emit('data', Buffer.from(JSON.stringify(replies.shift())));
          response.emit('end');
        });
      };
      return request;
    },
  },
}));
const canvas = vi.hoisted(() => ({ token: null as string | null, login: vi.fn() }));
vi.mock('../../../campus', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../campus')>()),
  getCampusSession: async () => ({}),
  flushCampusSession: async () => {},
  hiddenCampusLogin: canvas.login,
}));
vi.mock('../../../canvas', () => ({
  loadCanvasToken: () => canvas.token,
  classroomLoginUrl: async () =>
    'https://oc.sjtu.edu.cn/courses/1/external_tools/2?session_token=x',
}));
import {
  checkVideoLogin,
  listCourses,
  listVideos,
  parseAuditedStreams,
  parseStreams,
} from '../api';

beforeEach(() => {
  server.replies = [];
  server.repliesByPath.clear();
  server.urls = [];
  server.bodies = [];
  server.statuses = [];
  server.headers = [];
  canvas.token = null;
  canvas.login.mockReset();
});
const identity = { code: '0', result: { user: { code: 'test-user' } } };
// 毫秒时间戳按本地时区格式化，测试随时区运行都成立。
const termBegin = new Date(2026, 8, 14).getTime();
const termEnd = new Date(2027, 0, 31, 23, 59, 59).getTime();
const term = { id: 11, currentTerm: true, acteBeginDate: termBegin, acteEndDate: termEnd };
const day = (ms: number) => {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

it('treats the identity endpoint answering 500 as an expired session rather than an outage', async () => {
  server.replies = [{ code: '-1', status: 500 }];
  server.statuses = [500];
  await expect(checkVideoLogin()).rejects.toThrow('登录交大视频');
  expect(server.urls).toEqual(['https://v.sjtu.edu.cn/jy-application-resourcemanage/authority/me']);
});

it('logs in through the Canvas token once and retries the expired request', async () => {
  canvas.token = 'token';
  server.replies = [null, identity];
  server.statuses = [500, 200];
  await checkVideoLogin();
  expect(server.urls).toHaveLength(2);
  expect(canvas.login).toHaveBeenCalledOnce();
  const [url, probe] = canvas.login.mock.calls[0]!;
  expect(url).toBe('https://oc.sjtu.edu.cn/courses/1/external_tools/2?session_token=x');
  // 登录窗口的探测不能再触发 Canvas 登录，否则会等待自身。
  server.replies = [null, identity];
  server.statuses = [401, 200];
  await expect(probe()).rejects.toThrow('登录');
  await probe();
  expect(canvas.login).toHaveBeenCalledOnce();
});

it('reports the expired session instead of looping when Canvas login does not restore it', async () => {
  canvas.token = 'token';
  server.replies = [null, null];
  server.statuses = [401, 401];
  await expect(checkVideoLogin()).rejects.toThrow('登录交大视频');
  expect(canvas.login).toHaveBeenCalledOnce();
  canvas.login.mockRejectedValueOnce(new Error('登录超时'));
  server.replies = [null];
  server.statuses = [401];
  await expect(checkVideoLogin()).rejects.toThrow('通过 Canvas 登录交大视频失败：登录超时');
});

it('shares simultaneous identity checks without caching the login result across later calls', async () => {
  server.replies = [identity, identity];
  await Promise.all([checkVideoLogin(), checkVideoLogin()]);
  expect(server.urls).toHaveLength(1);
  await checkVideoLogin();
  expect(server.urls).toHaveLength(2);
});

it('retries a temporary API failure but does not retry an expired session', async () => {
  server.replies = [null, identity, []];
  server.statuses = [503, 200, 200];
  expect(await listCourses()).toEqual({ courses: [] });
  expect(server.urls[0]).toBe(server.urls[1]);
  server.replies = [null];
  server.statuses = [401];
  await expect(checkVideoLogin()).rejects.toThrow('登录');
  expect(server.urls).toHaveLength(4);
});

it('checks login before interpreting an empty curriculum as no courses', async () => {
  server.replies = [{ code: '-1', result: null }];
  await expect(listCourses()).rejects.toThrow('登录');
  expect(server.urls).toHaveLength(1);
});

it.each([[{ status: 200, result: [term] }], [[term]]])(
  'discovers the current term from either official response shape and loads all pages (%j)',
  async (termResponse) => {
    server.replies = [
      identity,
      termResponse,
      {
        ok: true,
        data: {
          records: [{ acteId: 11, teclId: 9000, subjCode: 'CS3313', subjName: '计算理论' }],
          pageCount: 2,
        },
      },
      {
        ok: true,
        data: {
          records: [
            { acteId: 11, teclId: 9000, subjCode: 'CS3313', subjName: '计算理论' },
            { acteId: 11, teclId: 9419, subjCode: 'CS2106', subjName: '大模型' },
          ],
          pageCount: 2,
        },
      },
      { ok: true, data: { records: [], pageCount: 0 } },
    ];
    expect(await listCourses()).toEqual({
      courses: [
        { id: 9000, code: 'CS3313', name: '计算理论' },
        { id: 9419, code: 'CS2106', name: '大模型' },
      ],
    });
    const url = new URL(server.urls[3]!);
    expect(url.searchParams.get('acteId')).toBe('11');
    expect(url.searchParams.get('courBeginTime')).toBe('2026-09-14 00:00:00');
    expect(url.searchParams.get('courEndTime')).toBe('2027-01-31 23:59:59');
    expect(url.searchParams.get('page.pageIndex')).toBe('2');
    expect(server.urls).toHaveLength(5);
    expect(server.urls.at(-1)).toContain('group_subject_vod_list/t-1');
  },
);

it('reports a changed page contract instead of silently returning an empty video list', async () => {
  server.replies = [identity, { ok: true, data: { unexpected: [] } }];
  await expect(listVideos(9000)).rejects.toThrow('数据');
});

describe.each(['courses', 'videos'] as const)('%s empty pages', (kind) => {
  const load = () => (kind === 'courses' ? listCourses() : listVideos(9000));
  beforeEach(() => {
    server.replies = kind === 'courses' ? [identity, [term]] : [identity];
  });

  it.each([null, []])('accepts a successful zero-count page with records=%j', async (records) => {
    server.replies.push({
      ok: true,
      dataOk: true,
      status: 200,
      data: { records, rowCount: 0, pageCount: 0 },
    });
    if (kind === 'courses')
      server.replies.push({
        ok: true,
        dataOk: true,
        data: { records, rowCount: 0, pageCount: 0 },
      });
    const expectedRequests = server.replies.length;
    await expect(load()).resolves.toEqual(kind === 'courses' ? { courses: [] } : []);
    expect(server.urls).toHaveLength(expectedRequests);
    const url = new URL(server.urls.at(-1)!);
    expect(url.pathname).toContain(
      kind === 'courses' ? 'group_subject_vod_list/t-1' : 'subject_vod_list_new',
    );
    expect(url.searchParams.get('page.pageIndex')).toBe('1');
    expect(url.searchParams.get('page.pageSize')).toBe('1000');
  });

  it.each([
    { records: null, rowCount: 1, pageCount: 0 },
    { records: null, pageCount: 0 },
    { rowCount: 0, pageCount: 0 },
  ])('rejects incomplete or inconsistent empty data without retry (%j)', async (data) => {
    server.replies.push({ ok: true, dataOk: true, status: 200, data });
    const expectedRequests = server.replies.length;
    await expect(load()).rejects.toThrow('列表数据格式已变化');
    expect(server.urls).toHaveLength(expectedRequests);
  });

  it.each([
    [{ ok: false, dataOk: true, status: 200 }, '接口请求失败'],
    [{ ok: true, dataOk: true, code: '-1' }, '登录'],
  ] as const)(
    'does not treat an unconfirmed or failed response as empty (%j)',
    async (status, error) => {
      server.replies.push({ ...status, data: { records: null, rowCount: 0, pageCount: 0 } });
      const expectedRequests = server.replies.length;
      await expect(load()).rejects.toThrow(error);
      expect(server.urls).toHaveLength(expectedRequests);
    },
  );
});

describe('on-demand course list', () => {
  beforeEach(() => {
    server.replies = [
      identity,
      [
        term,
        {
          id: 12,
          acteBeginDate: new Date(2026, 1, 23).getTime(),
          acteEndDate: new Date(2026, 5, 1).getTime(),
        },
      ],
      { ok: true, dataOk: true, data: { records: null, rowCount: 0, pageCount: 0 } },
    ];
  });

  it('merges on-demand courses into a nonempty timetable without merging same-name classes', async () => {
    const course = { acteId: 11, teclId: 9000, subjCode: 'PHYS', subjName: '大学物理' };
    server.replies[2] = { ok: true, data: { records: [course], pageCount: 1 } };
    server.replies.push({
      ok: true,
      data: {
        records: [
          { ...course, teclId: '9000' },
          { ...course, teclId: 9001 },
          { ...course, acteId: 10, teclId: 8999 },
          { ...course, acteId: 12, teclId: 9002 },
        ],
        pageCount: 1,
      },
    });
    await expect(listCourses()).resolves.toEqual({
      courses: [
        { id: 9000, code: 'PHYS', name: '大学物理' },
        { id: 9001, code: 'PHYS', name: '大学物理' },
      ],
    });
  });

  it.each([
    { teclId: 9000, subjName: '缺少学期' },
    { acteId: null, teclId: 9000, subjName: '无效学期' },
  ])('rejects incomplete on-demand course metadata (%j)', async (course) => {
    server.replies.push({ ok: true, data: { records: [course], pageCount: 1 } });
    await expect(listCourses()).rejects.toThrow('数据格式已变化');
  });
});

it('preserves video pagination, query parameters and field mapping', async () => {
  const video = {
    id: 12,
    courBeginTime: '2026-10-16 08:00:00',
    courEndTime: '2026-10-16 08:45:00',
  };
  server.replies = [
    identity,
    { ok: true, data: { records: [{ ...video, clroName: '教室', letiNumber: 1 }], pageCount: 2 } },
    {
      ok: true,
      data: { records: [{ ...video, id: 13, clroName: null, letiNumber: null }], pageCount: 2 },
    },
  ];
  await expect(listVideos(9000)).resolves.toEqual([
    { id: 12, start: video.courBeginTime, end: video.courEndTime, room: '教室', period: '1' },
    { id: 13, start: video.courBeginTime, end: video.courEndTime, room: '', period: '' },
  ]);
  expect(server.urls).toHaveLength(3);
  const query = new URL(server.urls[2]!).searchParams;
  expect(query.get('teclIds')).toBe('9000');
  expect(query.get('page.pageIndex')).toBe('2');
  expect(query.get('page.orders[0].asc')).toBe('false');
  expect(query.get('page.orders[0].field')).toBe('courBeginTime');
});

it('does not discard earlier pages when a later page unexpectedly reports zero total records', async () => {
  server.replies = [
    identity,
    { ok: true, data: { records: [{ id: 12 }], pageCount: 2 } },
    { ok: true, dataOk: true, data: { records: null, rowCount: 0, pageCount: 0 } },
  ];
  await expect(listVideos(9000)).rejects.toThrow('列表数据格式已变化');
  expect(server.urls).toHaveLength(3);
});

it('keeps both valid streams and rejects links outside the known media host', () => {
  const streams = parseStreams({
    courseVodViewList: [
      { url: 'https://live.sjtu.edu.cn/a.mp4?key=test', viewNum: 1, vodTime: 3308 },
      { url: 'https://live.sjtu.edu.cn/b.mp4?key=test', viewNum: 5, vodTime: 3309 },
    ],
  });
  expect(streams.map(({ view, duration }) => ({ view, duration }))).toEqual([
    { view: 1, duration: 3308 },
    { view: 5, duration: 3309 },
  ]);
  expect(() =>
    parseStreams({ courseVodViewList: [{ url: 'https://example.com/a.mp4', viewNum: 1 }] }),
  ).toThrow('地址');
});

describe('current-term filtering', () => {
  it('uses the term date range when no term is marked current, never the oldest term', async () => {
    const now = Date.now();
    const running = { id: 11, acteBeginDate: now - 86_400_000, acteEndDate: now + 86_400_000 };
    const before = {
      id: 9,
      acteBeginDate: now - 200 * 86_400_000,
      acteEndDate: now - 100 * 86_400_000,
    };
    server.replies = [
      identity,
      [running, before],
      {
        ok: true,
        data: {
          records: [{ acteId: 11, teclId: 9000, subjCode: 'PHYS', subjName: '大学物理' }],
          pageCount: 1,
        },
      },
      { ok: true, data: { records: [], pageCount: 0 } },
    ];
    await expect(listCourses()).resolves.toEqual({
      courses: [{ id: 9000, code: 'PHYS', name: '大学物理' }],
    });
    const curriculum = new URL(server.urls[2]!);
    expect(curriculum.searchParams.get('acteId')).toBe('11');
    expect(curriculum.searchParams.get('courBeginTime')).toBe(
      `${day(running.acteBeginDate)} 00:00:00`,
    );
    expect(curriculum.searchParams.get('courEndTime')).toBe(`${day(running.acteEndDate)} 23:59:59`);
  });

  it('returns no courses without requesting one when neither marker nor date range matches', async () => {
    const now = Date.now();
    server.replies = [
      identity,
      [
        { id: 11, acteBeginDate: now - 400 * 86_400_000, acteEndDate: now - 300 * 86_400_000 },
        { id: 10, acteBeginDate: now - 700 * 86_400_000, acteEndDate: now - 600 * 86_400_000 },
      ],
    ];
    await expect(listCourses()).resolves.toEqual({ courses: [] });
    expect(server.urls).toHaveLength(2);
  });

  it('drops curriculum records whose acteId does not match the selected term', async () => {
    server.replies = [
      identity,
      [term],
      {
        ok: true,
        data: {
          records: [
            { acteId: 11, teclId: 9000, subjCode: 'CS3313', subjName: '计算理论' },
            { acteId: 10, teclId: 8999, subjCode: 'OLD', subjName: '上学期课程' },
            { acteId: 12, teclId: 8998, subjCode: 'NEXT', subjName: '下学期课程' },
          ],
          pageCount: 1,
        },
      },
      { ok: true, data: { records: [], pageCount: 0 } },
    ];
    await expect(listCourses()).resolves.toEqual({
      courses: [{ id: 9000, code: 'CS3313', name: '计算理论' }],
    });
  });

  it('rejects term data without date bounds instead of silently picking another term', async () => {
    server.replies = [identity, [{ id: 11, currentTerm: true }]];
    await expect(listCourses()).rejects.toThrow('学期数据格式已变化');
    expect(server.urls).toHaveLength(2);
  });
});

describe('audited (旁听) courses', () => {
  const auditEnvelope = (items: unknown[]) => ({
    code: '0',
    success: true,
    data: { list: items, pageSize: 100, totalCount: items.length, totalPage: 1 },
  });
  const enrolled = { acteId: 11, teclId: 9000, subjCode: 'CS3313', subjName: '计算理论' };
  const enrolledCourse = { id: 9000, code: 'CS3313', name: '计算理论' };
  const approved = {
    acteId: 11,
    applyStatus: 1,
    subjCode: 'MA008',
    subjName: '机器学习',
    auditCourseResources: [{ resourceId: 7777, courseName: '机器学习' }],
  };
  const pending = {
    acteId: 11,
    applyStatus: 0,
    subjCode: 'PENDING',
    subjName: '申请中的课程',
    auditCourseResources: [{ resourceId: 7778 }],
  };
  const approvedByNameOnly = {
    acteId: '11',
    applyStatus: '1',
    subjCode: 'PHYS',
    subjName: '大学物理',
    auditCourseResources: [{ resourceId: 7779 }],
  };
  const auditedCourses = [
    { id: 7777, code: 'MA008', name: '机器学习', audited: true },
    { id: 7779, code: 'PHYS', name: '大学物理', audited: true },
  ];

  function loginCapturingToken(tokenUrl: (count: number) => string) {
    let logins = 0;
    canvas.login.mockImplementation(async (_url, probe, observe) => {
      logins += 1;
      observe?.(tokenUrl(logins));
      await probe();
    });
  }

  // 旁听凭据缓存在模块生命周期内；每个用例重新载入一份干净实例，避免相互影响。
  async function freshApi() {
    vi.resetModules();
    return await import('../api');
  }

  const auditPath = '/jy-application-resmgr/audit-course/my';
  const enrolledPage = { ok: true, data: { records: [enrolled], pageCount: 1 } };
  const emptyPage = { ok: true, data: { records: [], pageCount: 0 } };

  function mockCourseSources(...auditReplies: unknown[]) {
    canvas.token = 'token';
    loginCapturingToken(
      (count) => `https://v.sjtu.edu.cn/jy-application-resourcemanage-ui/?jwt_token=token-${count}`,
    );
    server.repliesByPath.set('/jy-application-resourcemanage/authority/me', [identity, identity]);
    server.repliesByPath.set(auditPath, auditReplies);
    server.replies = [[term], enrolledPage, emptyPage];
  }

  it('merges only current-term approved audited courses and sends the captured jwt-token', async () => {
    const previous = { ...approved, acteId: 10, auditCourseResources: [{ resourceId: 7780 }] };
    const next = { ...approved, acteId: 12, auditCourseResources: [{ resourceId: 7781 }] };
    mockCourseSources(auditEnvelope([previous, approved, pending, approvedByNameOnly, next]));
    const api = await freshApi();
    await expect(api.listCourses()).resolves.toEqual({
      courses: [enrolledCourse, ...auditedCourses],
    });
    expect(canvas.login).toHaveBeenCalledOnce();
    const index = server.urls.indexOf(`https://v.sjtu.edu.cn${auditPath}`);
    expect(server.headers[index]?.['jwt-token']).toBe('token-1');
    expect(server.headers[index]?.['Origin']).toBe('https://v.sjtu.edu.cn');
  });

  it('renews the portal credential once and retries when it is rejected', async () => {
    mockCourseSources(
      auditEnvelope([approved]),
      { code: '-1', message: '凭据已失效' },
      auditEnvelope([approved]),
    );
    const api = await freshApi();
    const expected = { courses: [enrolledCourse, auditedCourses[0]] };
    await expect(api.listCourses()).resolves.toEqual(expected);
    server.repliesByPath.set('/jy-application-resourcemanage/authority/me', [identity, identity]);
    server.replies = [[term], enrolledPage, emptyPage];
    await expect(api.listCourses()).resolves.toEqual(expected);
    expect(canvas.login).toHaveBeenCalledTimes(2);
    const portalHeaders = server.headers.filter((_, i) => server.urls[i]?.endsWith(auditPath));
    expect(portalHeaders.map((headers) => headers['jwt-token'])).toEqual([
      'token-1',
      'token-1',
      'token-2',
    ]);
  });

  it('keeps audited courses and reports a failed enrolled source', async () => {
    mockCourseSources(auditEnvelope([approved]));
    server.replies = [[term], { ok: false }];
    const api = await freshApi();
    await expect(api.listCourses()).resolves.toEqual({
      courses: [auditedCourses[0]],
      warning: expect.any(String),
    });
  });

  it('keeps enrolled courses and reports a malformed audit response', async () => {
    mockCourseSources({ code: '0', data: null });
    const api = await freshApi();
    await expect(api.listCourses()).resolves.toEqual({
      courses: [enrolledCourse],
      warning: expect.any(String),
    });
  });

  it('reports a load failure instead of an empty list when both sources fail', async () => {
    mockCourseSources({ code: '0', data: null });
    server.replies = [[term], { ok: false }];
    const api = await freshApi();
    await expect(api.listCourses()).rejects.toThrow('接口请求失败');
  });

  it('keeps the enrolled list when the portal credential is unavailable', async () => {
    canvas.token = 'token';
    canvas.login.mockRejectedValueOnce(new Error('登录超时'));
    const api = await freshApi();
    server.replies = [
      identity,
      [term],
      { ok: true, data: { records: [enrolled], pageCount: 1 } },
      { ok: true, data: { records: [], pageCount: 0 } },
    ];
    await expect(api.listCourses()).resolves.toEqual({
      courses: [enrolledCourse],
      warning: expect.any(String),
    });
    expect(server.urls).toHaveLength(4);
  });

  it('lists audited recordings through the portal detail endpoint', async () => {
    canvas.token = 'token';
    loginCapturingToken(
      () => 'https://v.sjtu.edu.cn/jy-application-resourcemanage-ui/?jwt_token=video-token',
    );
    const api = await freshApi();
    const begin = new Date(2026, 9, 16, 8, 0, 0).getTime();
    const end = new Date(2026, 9, 16, 8, 45, 0).getTime();
    server.replies = [
      { code: '-1', message: '凭据缺失' },
      identity,
      {
        code: '0',
        data: {
          videos: [
            { id: 99, refId: 12345, sort: 2, courBeginTime: begin, courEndTime: end },
            { refId: null, videoName: '缺少播放地址的录像' },
            { refId: 12346 },
          ],
        },
      },
    ];
    await expect(api.listVideos(7777, true)).resolves.toEqual([
      {
        id: 12345,
        portal: { resourceId: 7777, resVideoId: 99 },
        start: '2026-10-16 08:00:00',
        end: '2026-10-16 08:45:00',
        room: '',
        period: '2',
        audited: true,
      },
      {
        id: 12346,
        portal: { resourceId: 7777 },
        start: '',
        end: '',
        room: '',
        period: '',
        audited: true,
      },
    ]);
    expect(server.headers[0]?.['jwt-token']).toBeUndefined();
    expect(server.urls[2]).toBe(
      'https://v.sjtu.edu.cn/jy-application-resmgr/resmgr-resource/detail/auditCourse',
    );
    expect(server.headers[2]?.['jwt-token']).toBe('video-token');
  });

  it('resolves audited stream urls from the portal vod-info endpoint', async () => {
    canvas.token = 'token';
    loginCapturingToken(
      () => 'https://v.sjtu.edu.cn/jy-application-resourcemanage-ui/?jwt_token=stream-token',
    );
    const api = await freshApi();
    server.replies = [
      { code: '-1', message: '凭据缺失' },
      identity,
      {
        code: '0',
        data: {
          videoInfos: [
            { angle: 0, extendPlayUrls: ['//live.sjtu.edu.cn/mnt/record5/teacher.mp4?key=x'] },
            { angle: 3, playUrls: ['https://live.sjtu.edu.cn/mnt/record5/ppt.mp4?key=y'] },
            { angle: 1 },
          ],
        },
      },
    ];
    await expect(api.getStreams(12345, true)).resolves.toEqual([
      { url: 'https://live.sjtu.edu.cn/mnt/record5/teacher.mp4?key=x', view: 0, duration: 0 },
      { url: 'https://live.sjtu.edu.cn/mnt/record5/ppt.mp4?key=y', view: 3, duration: 0 },
    ]);
    expect(server.urls.at(-1)).toContain('vod-info-by-course-id?courseId=12345');
    expect(server.headers.at(-1)?.['jwt-token']).toBe('stream-token');
  });

  it('rejects audited stream links outside the known media host', () => {
    expect(() =>
      parseAuditedStreams({ videoInfos: [{ angle: 0, playUrls: ['https://example.com/a.mp4'] }] }),
    ).toThrow('地址');
    expect(parseAuditedStreams({ videoInfos: [] })).toEqual([]);
  });

  it('reads timed portal transcripts using the recording refId and course resourceId', async () => {
    const api = await freshApi();
    server.replies = [
      { code: '0', data: { afterAssemblyList: [{ bg: 1250, ed: 4321, res: '旁听文稿' }] } },
    ];
    await expect(
      api.getTranscript(12345, true, { resourceId: 7777, resVideoId: 99 }),
    ).resolves.toEqual({
      videoId: 12345,
      segments: [{ startMs: 1250, endMs: 4321, text: '旁听文稿' }],
    });
    expect(server.urls).toEqual([
      'https://v.sjtu.edu.cn/jy-application-resmgr/transfer/translate/front/detail',
    ]);
    expect(server.bodies).toEqual([
      { taskPlatform: 1, resourceId: 7777, courseId: 12345, useOriginal: true },
    ]);
  });

  it('falls back to portal video subtitles when both course versions are empty', async () => {
    const api = await freshApi();
    server.replies = [
      { code: '0', data: null },
      { code: '0', data: { afterAssemblyList: [] } },
      { code: '0', data: { beforeAssemblyList: [{ bg: '500', ed: '725', zh: '短句' }] } },
    ];
    const portal = { resourceId: 7777, resVideoId: 99 };
    await expect(api.getTranscript(12345, true, portal)).resolves.toEqual({
      videoId: 12345,
      segments: [{ startMs: 500, endMs: 725, text: '短句' }],
    });
    expect(server.bodies[1]).toMatchObject({ useOriginal: false });
    expect(server.bodies[2]).toEqual({ taskPlatform: 2, ...portal });
    server.replies = Array(3).fill({ code: '0', data: null });
    await expect(api.getTranscript(12345, true, portal)).resolves.toBeNull();
  });
});
