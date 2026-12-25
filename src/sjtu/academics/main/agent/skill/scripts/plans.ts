import { stat, writeFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { fileTypeFromBuffer } from 'file-type';
import { z } from 'zod';
import { freshness, tool } from '../../../../../../core/capabilities/domain-tools';
import { availablePath } from '../../../../../../modules/workspace/runtime';
import {
  CAMPUS_ORIGIN,
  fetchCampusScript,
  queryTeachingPage,
  readTeachingJson,
  requestTeachingScript,
  semesterParams,
  teachingPage,
  teachingPost,
  teachingSemester,
} from '../../../../../campus/runtime';

const cohort = z.string().regex(/^\d{4}$/);
const text = z.string().trim().min(1);
const programInput = z.strictObject({ cohort, major: text.optional(), page: teachingPage });

async function resolveMajor(year: string, major: string, menu: string) {
  const list = await requestTeachingScript(
    CAMPUS_ORIGIN + '/xtgl/comm_cxZydmList.html?gnmkdm=' + menu + '&njdm_id=' + year,
  );
  const majors = readTeachingJson(
    list,
    z.array(z.object({ zymc: z.string(), zyh_id: z.string().min(1) })),
  );
  const exact = majors.filter((row) => row.zymc === major);
  const matches = exact.length ? exact : majors.filter((row) => row.zymc.includes(major));
  if (matches.length === 1) return matches[0]!.zyh_id;
  return {
    freshness: freshness('realtime'),
    cohort: year,
    majorChoices: matches.map((row) => row.zymc),
  };
}

const planUrl = CAMPUS_ORIGIN + '/jxzxjhgl/pyjhkcxxcx_cxPyjhkcxxIndex.html?gnmkdm=N153521';
const planRow = z
  .object({
    njdm_id: z.string(),
    zymc: z.string().optional(),
    jgmc: z.string().optional(),
    zyfxmc: z.string().optional(),
    kch: z.string(),
    kcmc: z.string(),
    xf: z.string().optional(),
    zxs: z.number().optional(),
    kcxzmc: z.string().optional(),
    kclbmc: z.string().optional(),
    xfyqjdmc: z.string().optional(),
    jyxdxnm: z.string().optional(),
    jyxdxqm: z.string().optional(),
    yyxdxnxqmc: z.string().optional(),
    kkbmmc: z.string().optional(),
    zyhxkcbj: z.string().optional(),
  })
  .transform((row) => ({
    cohort: row.njdm_id,
    school: row.jgmc,
    major: row.zymc,
    direction: row.zyfxmc,
    courseCode: row.kch,
    courseName: row.kcmc,
    credits: row.xf,
    hours: row.zxs,
    category: row.kclbmc,
    nature: row.kcxzmc,
    module: row.xfyqjdmc,
    core: row.zyhxkcbj,
    recommendedYear: row.jyxdxnm,
    recommendedTerm: row.jyxdxqm,
    allowedTerms: row.yyxdxnxqmc,
    department: row.kkbmmc,
  }));

export const trainingPlan = tool(
  'Search planned courses by entry year and major or course name/code. Semester filters the recommended term.',
  programInput
    .extend({ course: text.optional(), semester: teachingSemester.optional() })
    .refine((input) => input.major || input.course, 'Provide a major or course.'),
  async ({ cohort, major, course, semester, page }) => {
    const params: Record<string, string> = { njdm_id: cohort };
    if (major) {
      const resolved = await resolveMajor(cohort, major, 'N153521');
      if (typeof resolved !== 'string') return resolved;
      params.zyh_id = resolved;
    }
    if (course) params.kch = course;
    if (semester) {
      const { xnm, xqm } = semesterParams(semester);
      params.jyxdxnm = xnm;
      params.jyxdxqm = xqm;
    }
    return queryTeachingPage(planUrl + '&doType=query', params, planRow, page, planUrl);
  },
);

const programsUrl =
  CAMPUS_ORIGIN + '/jxzxjhgl/jxzxjhck_cxJxzxjhckIndex.html?doType=query&gnmkdm=N153540';
const program = z.object({
  jxzxjhxx_id: text,
  njdm: z.string(),
  zymc: z.string(),
  zyh: z.string().optional(),
  xqmc: z.string().optional(),
  xz: z.string().optional(),
  zdxf: z.string().optional(),
  kcs: z.string().optional(),
  fjm: z.string().optional(),
  fjsclj: z.string().optional(),
});

async function findPrograms({ cohort, major, page }: z.output<typeof programInput>) {
  const params: Record<string, string> = { njdm_id: cohort };
  if (major) {
    const resolved = await resolveMajor(cohort, major, 'N153540');
    if (typeof resolved !== 'string') return resolved;
    params.zyh_id = resolved;
  }
  return queryTeachingPage(programsUrl, params, program, page);
}

export const programPlans = tool(
  'Find official degree programs, minimum credits and available original documents for an entry year.',
  programInput,
  async (input) => {
    const result = await findPrograms(input);
    if ('majorChoices' in result) return result;
    return {
      ...result,
      items: result.items.map((row) => ({
        programId: row.jxzxjhxx_id,
        cohort: row.njdm,
        major: row.zymc,
        majorCode: row.zyh,
        campus: row.xqmc,
        duration: row.xz,
        minimumCredits: row.zdxf,
        courseCount: row.kcs,
        attachment: row.fjsclj ? row.fjm : undefined,
      })),
    };
  },
);

export const downloadPlan = tool(
  'Save one official PDF or DOCX in an existing local directory without overwriting. Repeat the program_plans filters, page and programId.',
  programInput.extend({ programId: text, directory: text }),
  async (input) => {
    if (!isAbsolute(input.directory) || !(await stat(input.directory)).isDirectory())
      throw new Error('请指定已存在的本地绝对目录');
    const result = await findPrograms(input);
    const row =
      'items' in result
        ? result.items.find(
            (item) => item.jxzxjhxx_id === input.programId && item.njdm === input.cohort,
          )
        : undefined;
    if (!row?.fjm || !row.fjsclj) throw new Error('没有找到该方案附件，请核对专业、年级和页码');
    const file = await fetchCampusScript(
      CAMPUS_ORIGIN + '/xtgl/file_cxDownFile.html?gnmkdm=N153540',
      teachingPost({ fjm: row.fjm, fjsclj: row.fjsclj }, programsUrl),
    );
    if (!file.ok) throw new Error('培养方案下载失败，请检查校园登录后重试');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind = await fileTypeFromBuffer(bytes);
    if (!kind || !['pdf', 'docx'].includes(kind.ext))
      throw new Error('培养方案未返回有效 PDF 或 DOCX');
    const path = availablePath(
      input.directory,
      row.fjm.replace(/\.(pdf|docx)$/i, '') + '.' + kind.ext,
    );
    await writeFile(path, bytes, { flag: 'wx' });
    return { path, ref: { type: 'workspace', id: path } };
  },
);

const equivalence = z
  .object({
    thkch: z.string(),
    thkcmc: z.string(),
    thxf: z.string().optional(),
    tkkch: z.string(),
    tkkcmc: z.string(),
    tkxf: z.string().optional(),
    ccgx: z.string().optional(),
    tybj: z.string(),
  })
  .transform((row) => ({
    left: { courseCode: row.thkch, courseName: row.thkcmc, credits: row.thxf },
    relation: row.ccgx,
    right: { courseCode: row.tkkch, courseName: row.tkkcmc, credits: row.tkxf },
    enabled: row.tybj === '0',
  }));

export const courseEquivalences = tool(
  'Look up course comparison rows by course name/code. Preserve the order and relation printed by SJTU.',
  z.strictObject({ course: text, page: teachingPage }),
  ({ course, page }) =>
    queryTeachingPage(
      CAMPUS_ORIGIN + '/kcthgl/kcthxxwh_cxKcthjbxxIndex.html?doType=query&gnmkdm=N151505',
      { kch: course },
      equivalence,
      page,
    ),
);
