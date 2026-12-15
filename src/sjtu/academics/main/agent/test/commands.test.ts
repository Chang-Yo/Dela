import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { academicsCommands as commands } from '../skill/scripts/commands';

vi.mock('../../../../../core/data/credentials', () => ({ readCredential: () => null }));
const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

function grid(...items: unknown[]) {
  return Response.json({ items, totalResult: items.length, totalPage: 1 });
}
function form(index: number) {
  return Object.fromEntries(new URLSearchParams(String(fetchMock.mock.calls[index]![1]?.body)));
}

it('restricts progress to the signed-in student and keeps unknown requirements distinct from zero', async () => {
  expect(() => commands.study_progress.execute({ xh_id: 'other' })).toThrow();
  fetchMock
    .mockResolvedValueOnce(new Response('<input id="xh_id" value="private">'))
    .mockResolvedValueOnce(
      grid({
        level2: '<a href="#private">通识</a>',
        level3: '选修',
        hdxf: '0',
        xfyqjd_id: 'private',
      }),
    )
    .mockResolvedValueOnce(grid({ kcmc: '课程', xdzt: '21', cj: 'private' }));
  const result = await commands.study_progress.execute({ module: 1 });
  expect(result).toMatchObject({
    path: ['通识', '选修'],
    requiredCredits: null,
    earnedCredits: '0',
    courses: [{ status: '状态码 21' }],
  });
  expect(JSON.stringify(result)).not.toContain('private');
});

it('disambiguates majors and filters by cohort separately from the recommended semester', async () => {
  const labels = ['示例专业(01)', '示例专业(02)'];
  const majors = () => Response.json(labels.map((zymc, i) => ({ zymc, zyh_id: 'private' + i })));
  fetchMock
    .mockResolvedValueOnce(majors())
    .mockResolvedValueOnce(majors())
    .mockResolvedValueOnce(
      Response.json({
        totalResult: 65,
        totalPage: 3,
        items: [{ njdm_id: '2024', kch: 'CS01', kcmc: '课程', zyh_id: 'private1' }],
      }),
    );
  const query = { cohort: '2024', major: '示例专业' };
  await expect(commands.training_plan.execute(query)).resolves.toMatchObject({
    majorChoices: labels,
  });
  const result = await commands.training_plan.execute({
    ...query,
    major: labels[1],
    semester: '2026-2027-2',
    page: 2,
  });
  expect(form(2)).toMatchObject({
    njdm_id: '2024',
    zyh_id: 'private1',
    jyxdxnm: '2026',
    jyxdxqm: '12',
    'queryModel.currentPage': '2',
  });
  expect(result).toMatchObject({ nextPage: 3, total: 65, items: [{ courseCode: 'CS01' }] });
  expect(JSON.stringify(result)).not.toContain('private');
});

it('queries only a class returned for this student and does not expose internal identifiers', async () => {
  const course = { kch: 'CS01', kcmc: '课程', jxbmc: '一班', jxb_id: 'private' };
  const query = { semester: '2024-2025-3', courseCode: 'CS01' };
  expect(() => commands.grade_details.execute({ ...query, jxb_id: 'other' })).toThrow();
  fetchMock
    .mockResolvedValueOnce(grid(course, { ...course, jxbmc: '二班', jxb_id: 'other' }))
    .mockResolvedValueOnce(grid(course))
    .mockResolvedValueOnce(grid({ xmblmc: '平时', xmcj: 0, xh: 'private' }));
  await expect(commands.grade_details.execute(query)).rejects.toThrow('教学班');
  const result = await commands.grade_details.execute({ ...query, className: '一班' });
  expect(form(2)).toMatchObject({ xnm: '2024', xqm: '16', jxb_id: 'private' });
  expect(result).toMatchObject({ components: { items: [{ name: '平时', score: 0 }] } });
  expect(JSON.stringify(result)).not.toContain('private');
});

const range = { startSemester: '2024-2025-1', endSemester: '2025-2026-2' };
function gpaForm() {
  fetchMock
    .mockResolvedValueOnce(
      new Response(`
    <button id="btn_tj"></button><select id="qsXnxq"><option value="202403"></option></select>
    <select id="zzXnxq"><option value="202512"></option></select>
    <input id="tjfw" value="njzy"><input id="cjblws"><input id="jdblws"><input id="tjqckc_id">
    <input type="radio" name="cjxzm" value="last" checked>
    <input type="checkbox" name="atjc" value="1">
    <select id="cjcx"><option value="qbkc">全部课程</option><option value="hxkc">核心课程</option></select>
  `),
    )
    .mockResolvedValueOnce(
      Response.json([
        { zdm: 'cjcx', szzlx: '2', szz: 'hxkc' },
        { zdm: 'tjqckc', szzlx: '5', szz: 'X1,X2' },
        { zdm: 'atjc', szzlx: '4', szz: '1' },
        { zdm: 'cjblws', szzlx: '1', szz: '3' },
        { zdm: 'jdblws', szzlx: '1', szz: '4' },
      ]),
    );
}

it('uses official exclusions, term codes and ranks and reads counted courses from the same statistic', async () => {
  gpaForm();
  fetchMock
    .mockResolvedValueOnce(Response.json('统计成功！'))
    .mockResolvedValueOnce(
      grid({
        gpa: '3.2',
        gpapm: '7/30',
        xjfpm: '6/30',
        kcfw: '核心课程',
        ms: '2',
        tj_id: 'private',
        xm: 'private',
      }),
    )
    .mockResolvedValueOnce(
      grid({ xnm: '2024', xqm: '3', kch: 'CS01', kcmc: '课程', cj: 'A', bfzcj: 90, xh: 'private' }),
    );
  const result = await commands.gpa.execute({ ...range, detail: 'counted' });
  expect(form(2)).toMatchObject({
    kch_ids: 'X1,X2',
    kcfw: 'hxkc',
    qsXnxq: '202403',
    zzXnxq: '202512',
    xjzt: '1',
    pjjdblws: '4',
  });
  expect(form(4).tj_id).toBe('private');
  expect(result).toMatchObject({
    gpaRank: '7/30',
    academicScoreRank: '6/30',
    records: { items: [{ semester: '2024-2025-1', percent: 90 }] },
  });
  expect(JSON.stringify(result)).not.toContain('private');
});

it('refuses invalid ranges and does not read stale statistics after a failed calculation', async () => {
  expect(() => commands.gpa.execute({ ...range, endSemester: '2023-2024-1' })).toThrow();
  gpaForm();
  fetchMock.mockResolvedValueOnce(Response.json('未统计成功'));
  await expect(commands.gpa.execute(range)).rejects.toThrow('未确认');
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it('downloads only a listed attachment and keeps local edits', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dela-program-'));
  try {
    const input = { directory, cohort: '2024', programId: 'plan' };
    const program = {
      jxzxjhxx_id: 'plan',
      njdm: '2024',
      zymc: '专业',
      fjm: '计划.pdf',
      fjsclj: 'private',
    };
    fetchMock
      .mockResolvedValueOnce(grid(program))
      .mockResolvedValueOnce(grid(program))
      .mockResolvedValueOnce(new Response('%PDF-1.7\nexample'));
    await expect(
      commands.download_plan.execute({ ...input, programId: 'another' }),
    ).rejects.toThrow('附件');
    const original = join(directory, '计划.pdf');
    await writeFile(original, 'edited');
    const result = await commands.download_plan.execute(input);
    expect(result).toMatchObject({ path: join(directory, '计划 (2).pdf') });
    expect(await readFile(original, 'utf8')).toBe('edited');
    expect(JSON.stringify(result)).not.toContain('private');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it('replays only the original query after a campus sign-in and never follows foreign redirects', async () => {
  const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });
  fetchMock
    .mockResolvedValueOnce(redirect('/login'))
    .mockResolvedValueOnce(redirect('https://jaccount.sjtu.edu.cn/login'))
    .mockResolvedValueOnce(redirect('http://i.sjtu.edu.cn/jaccountlogin?code=private'))
    .mockResolvedValueOnce(new Response('ok'))
    .mockResolvedValueOnce(
      grid({ xnm: '2025', xqm: '12', cj: 'A', kch: 'CS01', kcmc: '课程', xm: 'private' }),
    );
  const result = await commands.grades.execute({ semester: range.endSemester });
  expect(result).toMatchObject({ items: [{ semester: range.endSemester, score: 'A' }] });
  expect(JSON.stringify(result)).not.toContain('private');
  expect(form(0)).toEqual(form(4));
  expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith('https://'))).toBe(true);
  fetchMock
    .mockResolvedValueOnce(redirect('/login'))
    .mockResolvedValueOnce(redirect('https://example.org/'));
  await expect(commands.grades.execute({})).rejects.toThrow('登录');
  expect(fetchMock).toHaveBeenCalledTimes(7);
});
