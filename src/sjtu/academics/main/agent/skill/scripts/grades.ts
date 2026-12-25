import { load } from 'cheerio';
import { z } from 'zod';
import { freshness, tool } from '../../../../../../core/capabilities/domain-tools';
import {
  CAMPUS_ORIGIN,
  queryTeachingPage,
  readTeachingJson,
  requestTeachingScript,
  semesterParams,
  teachingPage,
  teachingPost,
  teachingSemester,
} from '../../../../../campus/runtime';

const grade = z
  .object({
    xnm: z.string(),
    xqm: z.enum(['3', '12', '16']),
    kch: z.string(),
    kcmc: z.string(),
    cj: z.string(),
    xf: z.string().optional(),
    bfzcj: z.union([z.string(), z.number()]).optional(),
    jd: z.union([z.string(), z.number()]).optional(),
    kcxzmc: z.string().optional(),
    kclbmc: z.string().optional(),
    ksxz: z.string().optional(),
    khfsmc: z.string().optional(),
    jsxm: z.string().optional(),
    kkbmmc: z.string().optional(),
    cjxzmc: z.string().optional(),
    jxbmc: z.string().optional(),
  })
  .transform((row) => ({
    semester: row.xnm + '-' + (Number(row.xnm) + 1) + '-' + { '3': 1, '12': 2, '16': 3 }[row.xqm],
    courseCode: row.kch,
    courseName: row.kcmc,
    className: row.jxbmc,
    score: row.cj,
    percent: row.bfzcj,
    credits: row.xf,
    gradePoint: row.jd,
    nature: row.kcxzmc,
    category: row.kclbmc,
    examType: row.ksxz,
    gradeType: row.cjxzmc,
    assessment: row.khfsmc,
    teacher: row.jsxm,
    department: row.kkbmmc,
  }));

export const grades = tool(
  'Read personal historical grades. Limit to a term when possible. Omit semester for all terms.',
  z.strictObject({ semester: teachingSemester.optional(), page: teachingPage }),
  ({ semester, page }) =>
    queryTeachingPage(
      CAMPUS_ORIGIN + '/cjcx/cjcx_cxXsgrcj.html?doType=query&gnmkdm=N305005',
      semester ? semesterParams(semester) : { xnm: '', xqm: '' },
      grade,
      page,
    ),
);

const gradedCourse = z.object({
  kch: z.string(),
  kcmc: z.string(),
  jxb_id: z.string().min(1),
  jxbmc: z.string().optional(),
  xf: z.string().optional(),
  zpcj: z.string().optional(),
});
const component = z
  .object({ xmblmc: z.string(), xmcj: z.union([z.number(), z.string()]).optional() })
  .transform((row) => ({ name: row.xmblmc, score: row.xmcj }));

export const gradeDetails = tool(
  'List courses with grading records for a term. Repeat with courseCode and, if ambiguous, className for the score breakdown.',
  z.strictObject({
    semester: teachingSemester,
    courseCode: z.string().trim().min(1).optional(),
    className: z.string().trim().min(1).optional(),
    page: teachingPage,
    componentPage: teachingPage,
  }),
  async ({ semester, courseCode, className, page, componentPage }) => {
    const term = semesterParams(semester);
    const result = await queryTeachingPage(
      CAMPUS_ORIGIN + '/cjcx/cjcx_cxXsKcList.html?gnmkdm=N305007',
      term,
      gradedCourse,
      page,
    );
    const courses = result.items.map((row) => ({
      courseCode: row.kch,
      courseName: row.kcmc,
      className: row.jxbmc,
      credits: row.xf,
      totalScore: row.zpcj,
    }));
    if (!courseCode) return { ...result, semester, items: courses };
    const matches = result.items.filter(
      (row) => row.kch === courseCode && (!className || row.jxbmc === className),
    );
    if (matches.length !== 1)
      throw new Error(
        matches.length
          ? '同一课程有多个教学班，请指定 className'
          : '本页未找到课程，请先查询该学期成绩明细列表并核对页码',
      );
    const selected = matches[0]!;
    const parts = await queryTeachingPage(
      CAMPUS_ORIGIN + '/cjcx/cjcx_cxXsXmcjList.html?gnmkdm=N305007',
      { ...term, jxb_id: selected.jxb_id },
      component,
      componentPage,
    );
    return { semester, course: courses[result.items.indexOf(selected)], components: parts };
  },
);

const gpaUrl = CAMPUS_ORIGIN + '/cjpmtj/gpapmtj_cxGpaxjfcxIndex.html?gnmkdm=N309131';
const defaults = z.array(
  z.object({ szz: z.string().nullish(), szzlx: z.coerce.string(), zdm: z.string().regex(/^\w+$/) }),
);

function termCode(semester: string) {
  const { xnm, xqm } = semesterParams(semester);
  return xnm + xqm.padStart(2, '0');
}

// 按教务网页面载入学校的默认统计条件，避免本地重算时漏掉排除课程和特殊成绩。
async function statisticsParams(start: string, end: string, scope?: 'all' | 'core') {
  const $ = load(await requestTeachingScript(gpaUrl + '&layout=default'));
  const from = termCode(start);
  const to = termCode(end);
  if (
    !$('#btn_tj').length ||
    !$('#qsXnxq option[value="' + from + '"]').length ||
    !$('#zzXnxq option[value="' + to + '"]').length
  )
    throw new Error('教务网未开放该统计区间，请核对学期');
  const fields = readTeachingJson(
    await requestTeachingScript(CAMPUS_ORIGIN + '/cjgl/common_cxGnzdxxList.html?gnmkdm=N309130'),
    defaults,
  );
  for (const { szz, szzlx, zdm } of fields) {
    if (!szz) continue;
    if (szzlx === '3' || szzlx === '4') {
      const values = szz.split(',');
      $('input[name="' + zdm + '"]').each((_, e) => {
        if (values.includes($(e).attr('value') ?? '')) $(e).attr('checked', 'checked');
      });
    } else $('#' + zdm + (szzlx === '5' ? '_id' : '')).val(szz);
  }
  const checked = (name: string) =>
    $('input[name="' + name + '"]:checked')
      .map((_, e) => $(e).attr('value'))
      .get();
  const value = (id: string) => String($('#' + id).val() ?? '');
  const params: Record<string, string> = {
    qsXnxq: from,
    zzXnxq: to,
    tjgx: checked('tjgx').join(),
    alsfj: (checked('bkalsfj').length ? 'bk' : '') + (checked('cxalsfj').length ? 'cx' : ''),
    sspjfblws: value('cjblws'),
    pjjdblws: value('jdblws'),
    bjpjf: checked('bjpjf').join() || 'wbz',
    bjjd: checked('bjjd').join() || 'wbz',
    kch_ids: value('tjqckc_id'),
    bcjkc_id: value('bcjkc_id'),
    bcjkz_id: value('bcjkz_id'),
    cjkz_id: value('cjkz_id'),
    cjxzm: checked('cjxzm').join(),
    kcfw: scope ? { all: 'qbkc', core: 'hxkc' }[scope] : value('cjcx'),
    tjfw: value('tjfw'),
  };
  for (const key of checked('atjc')) {
    if (key === '1' || key === '2') params.xjzt = key === '1' ? '1' : '0';
    if (key === '3' || key === '4') params.zczt = key === '3' ? '1' : '0';
    if (key === '5' || key === '6') params.sfzx = key === '5' ? '1' : '0';
  }
  if (
    !params.sspjfblws ||
    !params.pjjdblws ||
    !params.cjxzm ||
    params.tjfw !== 'njzy' ||
    !['hxkc', 'qbkc'].includes(params.kcfw!)
  )
    throw new Error('无法确认学校的 GPA 统计规则，请到教务网核对');
  return params;
}

const summary = z.object({
  tj_id: z.string().min(1),
  kcfw: z.string(),
  gpa: z.string().optional(),
  gpapm: z.string().optional(),
  xjf: z.string().optional(),
  xjfpm: z.string().optional(),
  ms: z.string(),
  bjgms: z.string().optional(),
  zxf: z.string().optional(),
  hdxf: z.string().optional(),
  bjgxf: z.string().optional(),
  tgl: z.string().optional(),
});

export const gpa = tool(
  'Run official GPA and 学积分 statistics for an inclusive range. Defaults to school settings. Optional detail lists counted courses or all courses.',
  z
    .strictObject({
      startSemester: teachingSemester,
      endSemester: teachingSemester,
      scope: z.enum(['core', 'all']).optional(),
      detail: z.enum(['counted', 'all']).optional(),
      page: teachingPage,
    })
    .refine((v) => v.startSemester <= v.endSemester, 'Choose a chronological semester range.'),
  async ({ startSemester, endSemester, scope, detail, page }) => {
    const params = await statisticsParams(startSemester, endSemester, scope);
    const message = await requestTeachingScript(
      CAMPUS_ORIGIN + '/cjpmtj/gpapmtj_tjGpapmtj.html?gnmkdm=N309131',
      teachingPost(params, gpaUrl),
    );
    if (readTeachingJson(message, z.string()) !== '统计成功！')
      throw new Error('教务网未确认统计成功，请到 GPA / 学积分查询页核对');
    const result = await queryTeachingPage(gpaUrl + '&doType=query', params, summary, 1, gpaUrl);
    const row = result.items[0];
    if (
      !row ||
      result.total !== 1 ||
      row.kcfw !== (params.kcfw === 'hxkc' ? '核心课程' : '全部课程')
    )
      throw new Error('未取得对应范围的个人统计，请到教务网核对');
    const output = {
      freshness: freshness('realtime'),
      startSemester,
      endSemester,
      scope: row.kcfw,
      rankingGroup: '同年级同专业',
      gpa: row.gpa,
      gpaRank: row.gpapm,
      academicScore: row.xjf,
      academicScoreRank: row.xjfpm,
      courses: row.ms,
      failedCourses: row.bjgms,
      totalCredits: row.zxf,
      earnedCredits: row.hdxf,
      failedCredits: row.bjgxf,
      passRate: row.tgl,
    };
    if (!detail) return output;
    const path = detail === 'counted' ? 'cxTjmxView' : 'cxAllCjxx';
    const records = await queryTeachingPage(
      CAMPUS_ORIGIN + '/cjpmtj/gpapmtj_' + path + '.html?doType=query&gnmkdm=N309131',
      { tj_id: row.tj_id },
      grade,
      page,
      gpaUrl,
    );
    return { ...output, detail, records };
  },
);
