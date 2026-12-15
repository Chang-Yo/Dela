import { load } from 'cheerio';
import { z } from 'zod';
import { freshness, tool } from '../../../../../../core/capabilities/domain-tools';
import { currentSemester } from '../../../../../campus/contract';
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

const termPage = { semester: teachingSemester.optional(), page: teachingPage };
const keyword = z.string().trim().min(1);
const text = z.string().optional();

function plainText(value: string) {
  const $ = load(value, {}, false);
  $('script,style,iframe').remove();
  $('br').replaceWith('\n');
  $('p,li,div,tr').append('\n');
  return $.root()
    .text()
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

const offering = z
  .object({
    kcdm: z.string(),
    kcmc: z.string(),
    jxbmc: text,
    kkbm: text,
    rkjs: text,
    kcap: text,
    js: text,
    xkrs: z.number().optional(),
    xf: text,
    xs: z.number().optional(),
    skyy: text,
    sftsk: text,
    kzmc: text,
    nj: text,
    xkbz: text,
  })
  .transform((row) => ({
    courseCode: row.kcdm,
    courseName: row.kcmc,
    className: row.jxbmc,
    department: row.kkbm,
    teacher: row.rkjs?.replace(/\w+\|/g, ''),
    schedule: row.kcap && plainText(row.kcap),
    classroom: row.js,
    enrolled: row.xkrs,
    credits: row.xf,
    hours: row.xs,
    language: row.skyy,
    generalEducation: row.sftsk,
    module: row.kzmc,
    cohort: row.nj,
    note: row.xkbz,
  }));

const offeringsPage =
  CAMPUS_ORIGIN + '/design/viewFunc_cxDesignFuncPageIndex.html?gnmkdm=N2199113&layout=default';

export const offerings = tool(
  'Search official current or past SJTU class sections. Filter by course name/code, department, cohort, class name or general education.',
  z.strictObject({
    ...termPage,
    course: keyword.optional(),
    department: keyword.optional(),
    cohort: z
      .string()
      .regex(/^\d{4}$/)
      .optional(),
    className: keyword.optional(),
    generalEducation: z.boolean().optional(),
  }),
  async ({
    semester = currentSemester(),
    course,
    department,
    cohort,
    className,
    generalEducation,
    page,
  }) => {
    const params: Record<string, string> = semesterParams(semester);
    if (course) params.kcdm = course;
    if (className) params.jxbmc = className;
    if (cohort) params.nj = cohort;
    if (generalEducation !== undefined) params.sftsk = generalEducation ? '是' : '否';
    if (department) {
      const $ = load(await requestTeachingScript(offeringsPage));
      const choices = $('select[name=kkbm_id] option')
        .toArray()
        .filter((e) => e.attribs.value && $(e).text().includes(department));
      const match =
        choices.find((e) => $(e).text().trim() === department) ??
        (choices.length === 1 ? choices[0] : undefined);
      if (!match) return { semester, departmentChoices: choices.map((e) => $(e).text().trim()) };
      params.kkbm_id = match.attribs.value!;
    }
    const url =
      CAMPUS_ORIGIN +
      '/design/funcData_cxFuncDataList.html?func_widget_guid=8B04B7BBB49C4455E0530200A8C06482&gnmkdm=N2199113';
    return { semester, ...(await queryTeachingPage(url, params, offering, page, offeringsPage)) };
  },
);

const syllabusId = z.string().regex(/^[\w-]{1,100}$/);
const outline = z
  .object({
    kcdg_id: syllabusId,
    kch: z.string(),
    kcmc: z.string(),
    kcfzrmc: text,
    kkbmmc: text,
    xf: text,
    zxs: text,
    kclxmc: text,
  })
  .transform((row) => ({
    syllabusId: row.kcdg_id,
    courseCode: row.kch,
    courseName: row.kcmc,
    coordinator: row.kcfzrmc?.replace(/\(\w+\)/g, ''),
    department: row.kkbmmc,
    credits: row.xf,
    hours: row.zxs,
    type: row.kclxmc,
  }));

export const syllabi = tool(
  'Search official syllabi by term and course name or code. Select by coordinator and syllabusId.',
  z.strictObject({ ...termPage, course: keyword }),
  async ({ semester = currentSemester(), course, page }) => ({
    semester,
    ...(await queryTeachingPage(
      CAMPUS_ORIGIN + '/kckgl/kcdgwh_cxKcdgwhIndex.html?doType=query&gnmkdm=N151029',
      { ...semesterParams(semester), kch: course },
      outline,
      page,
    )),
  }),
);

const rich = z.string().transform(plainText).optional();
const chapter = z
  .object({ zj: rich, jxnr: rich, xs: text, jxfs: rich, kcrrd: rich, dykcmb: rich })
  .transform((row) => ({
    chapter: row.zj,
    content: row.jxnr,
    hours: row.xs,
    method: row.jxfs,
    focus: row.kcrrd,
    objectives: row.dykcmb,
  }));
const book = z.object({ jcmc: z.string(), jczz: text, cbs: text, cbrq: text }).transform((row) => ({
  title: row.jcmc,
  authors: row.jczz,
  publisher: row.cbs,
  publicationDate: row.cbrq,
}));

export const syllabus = tool(
  'Read one official syllabus by syllabusId from syllabi, including assessment, chapters and textbooks where published.',
  z.strictObject({ syllabusId }),
  async ({ syllabusId }) => {
    const url = CAMPUS_ORIGIN + '/kckgl/kcdgwh_ckKcdgxx.html?gnmkdm=N151029&kcdg_id=' + syllabusId;
    const $ = load(await requestTeachingScript(url));
    const field = (name: string) => String($('#' + name).val() ?? '').trim();
    if (!field('kch_id') || !field('xnm') || !field('xqm') || !field('kcmc_cx'))
      throw new Error('未找到课程大纲，请重新查询该学期的大纲列表');
    const params = new URLSearchParams({
      gnmkdm: 'N151029',
      'model.kch_id': field('kch_id'),
      'model.xnm': field('xnm'),
      'model.xqm': field('xqm'),
    });
    const base = CAMPUS_ORIGIN + '/kckgl/kcdgwh_cx';
    const chapters = await requestTeachingScript(
      base + 'Jxnrjdxx.html?doType=query&' + params,
      teachingPost({}, url),
    );
    params.set('model.lyFlag', field('lyFlag'));
    const books = await requestTeachingScript(
      base + 'Jckcxx.html?' + params,
      teachingPost({}, url),
    );
    return {
      freshness: freshness('realtime'),
      syllabusId,
      courseCode: field('kch'),
      courseName: field('kcmc_cx'),
      credits: field('xf'),
      hours: field('zxs'),
      coordinator: field('kcfzrmc').replace(/\(\w+\)/g, ''),
      language: field('kcsyfwhskyymc'),
      prerequisites: field('xxkcmc'),
      followUp: field('hxkcmc'),
      introduction: plainText(field('zwkcjj')),
      introductionEn: plainText(field('ywkcjj')),
      objectives: plainText(field('kcmb')),
      assessment: plainText(field('khfs')),
      chapters: readTeachingJson(chapters, z.object({ items: z.array(chapter) })).items,
      textbooks: readTeachingJson(books, z.object({ items: z.array(book) })).items,
    };
  },
);

const progress = z
  .object({
    kch: z.string(),
    kcmc: z.string(),
    jxbmc: text,
    xsmc: text,
    skxzmc: text,
    xiaoqmc: text,
    xf: text,
    zhxs: z.number().optional(),
    kcxzmc: text,
    rlztmc: text,
  })
  .transform((row) => ({
    courseCode: row.kch,
    courseName: row.kcmc,
    className: row.jxbmc,
    hourType: row.xsmc,
    instruction: row.skxzmc,
    campus: row.xiaoqmc,
    credits: row.xf,
    hours: row.zhxs,
    nature: row.kcxzmc,
    status: row.rlztmc,
  }));

export const teachingProgress = tool(
  'Find official teaching progress records for a course. Use syllabus for chapter content.',
  z.strictObject({
    ...termPage,
    courseCode: keyword,
    teacher: keyword.optional(),
    className: keyword.optional(),
    week: z.int().min(1).max(30).optional(),
  }),
  async ({ semester = currentSemester(), courseCode, teacher, className, week, page }) => {
    const params = {
      ...semesterParams(semester),
      kch: courseCode,
      jsxm: teacher ?? '',
      jxbmc: className ?? '',
      zc: week ? String(week) : '',
    };
    return {
      semester,
      ...(await queryTeachingPage(
        CAMPUS_ORIGIN + '/jxjcgl/jxjcwh_cxJxjdcxdcIndex.html?doType=query&gnmkdm=N155325',
        params,
        progress,
        page,
      )),
    };
  },
);
