import { z } from 'zod';
import { freshness, tool } from '../../../../../../core/capabilities/domain-tools';
import { currentSemester } from '../../../../../campus/contract';
import {
  CAMPUS_ORIGIN,
  queryTeachingPage,
  readTeachingJson,
  requestTeachingScript,
  scheduleRequest,
  semesterParams,
  teachingPage,
  teachingSemester,
} from '../../../../../campus/runtime';

const lesson = z.object({
  kcmc: z.string(),
  kch: z.string().optional(),
  xm: z.string().optional(),
  xf: z.string().optional(),
  xqj: z.string().regex(/^[1-7]$/),
  jc: z.string().optional(),
  jcs: z.string().optional(),
  zcd: z.string().optional(),
  xqmc: z.string().optional(),
  cdmc: z.string().optional(),
  jxbmc: z.string().optional(),
});

const schedule = z.object({
  kbList: z.array(lesson),
  zs: z.coerce.number().int().optional(),
  rqazcList: z.array(z.object({ xqj: z.number(), rq: z.string() })).optional(),
  sjkList: z
    .array(
      z.object({
        kcmc: z.string(),
        jsxm: z.string().optional(),
        sksj: z.string().optional(),
        jxdd: z.string().optional(),
        qsjsz: z.string().optional(),
        xf: z.string().optional(),
      }),
    )
    .optional(),
});

export const onlineSchedule = tool(
  'Read the live SJTU undergraduate timetable for a term or teaching week, including past terms.',
  z.strictObject({
    semester: teachingSemester.optional(),
    week: z.int().min(1).max(30).optional(),
  }),
  async ({ semester = currentSemester(), week }) => {
    const { url, options } = scheduleRequest(semester, week);
    const data = readTeachingJson(await requestTeachingScript(url, options), schedule);
    if (week !== undefined && data.zs !== week)
      throw new Error('教务网未返回指定教学周，请核对学期和周次');
    return {
      semester,
      week,
      freshness: freshness('realtime'),
      items: data.kbList.map((row) => ({
        courseName: row.kcmc,
        courseCode: row.kch,
        className: row.jxbmc,
        teacher: row.xm,
        credits: row.xf,
        weekday: Number(row.xqj),
        date: week ? data.rqazcList?.find((day) => day.xqj === Number(row.xqj))?.rq : undefined,
        periods: row.jc || row.jcs,
        weeks: row.zcd,
        campus: row.xqmc,
        classroom: row.cdmc,
      })),
      practice: data.sjkList?.map((row) => ({
        courseName: row.kcmc,
        teacher: row.jsxm,
        credits: row.xf,
        time: row.sksj,
        weeks: row.qsjsz,
        location: row.jxdd,
      })),
    };
  },
);

const exam = z
  .object({
    kcmc: z.string(),
    kch: z.string().optional(),
    ksmc: z.string().optional(),
    kssj: z.string().optional(),
    cdmc: z.string().optional(),
    cdxqmc: z.string().optional(),
    ksfs: z.string().optional(),
    khfs: z.string().optional(),
    jxbmc: z.string().optional(),
  })
  .transform((row) => ({
    courseName: row.kcmc,
    courseCode: row.kch,
    exam: row.ksmc,
    time: row.kssj,
    campus: row.cdxqmc,
    room: row.cdmc,
    format: row.ksfs,
    assessment: row.khfs,
    className: row.jxbmc,
  }));

export const examSchedule = tool(
  'Read published personal exams, rooms and times for the current or a historical term.',
  z.strictObject({ semester: teachingSemester.optional(), page: teachingPage }),
  async ({ semester = currentSemester(), page }) => ({
    semester,
    timezone: 'Asia/Shanghai',
    ...(await queryTeachingPage(
      CAMPUS_ORIGIN + '/kwgl/kscx_cxXsksxxIndex.html?doType=query&gnmkdm=N358105',
      semesterParams(semester),
      exam,
      page,
    )),
  }),
);
