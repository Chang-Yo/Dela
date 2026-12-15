import { load } from 'cheerio';
import { z } from 'zod';
import { freshness, tool } from '../../../../../../core/capabilities/domain-tools';
import {
  CAMPUS_ORIGIN,
  requestTeachingScript,
  readTeachingJson,
  teachingPost,
} from '../../../../../campus/runtime';
import { grades, gradeDetails, gpa } from './grades';
import { trainingPlan, programPlans, downloadPlan, courseEquivalences } from './plans';

const progressUrl = CAMPUS_ORIGIN + '/xjyj/xsxyqk_ckXsXyxxHtmlView.html?gnmkdm=N551225';
const label = z.string().transform((html) => load(html).text().trim());
const requirement = z.object({
  level2: label,
  level3: label,
  level4: label.optional(),
  level5: label.optional(),
  yqzdxf: z.string().optional(),
  hdxf: z.string(),
  xfyqjd_id: z.string().min(1),
});
const course = z.object({
  kch: z.string().optional(),
  kcmc: z.string(),
  xf: z.string().optional(),
  xdzt: z.string().optional(),
  jyxdxnmc: z.string().optional(),
  jyxdxqmc: z.string().optional(),
});
const statuses: Record<string, string> = {
  '1': '在修',
  '2': '未过',
  '3': '未修',
  '4': '已修',
  '5': '校内被替代课程',
  '6': '校内替代课程',
  '7': '校内课程替节点',
  '8': '校外课程替代/校外课程替代节点',
  '9': '校内被认定课',
};

const studyProgress = tool(
  'Read SJTU degree requirements and earned credits. Pass a returned module number to list its courses.',
  z.strictObject({ module: z.number().int().positive().optional() }),
  async ({ module }) => {
    const page = load(await requestTeachingScript(progressUrl));
    const student = page('input#xh_id').attr('value');
    if (!student) throw new Error('无法读取本人修业信息，请检查校园登录及修业查询权限');
    const body = { xh_id: student };
    const text = await requestTeachingScript(
      progressUrl + '&doType=query',
      teachingPost(body, progressUrl),
    );
    const { items } = readTeachingJson(text, z.object({ items: z.array(requirement) }));
    const modules = items.map((row, i) => ({
      module: i + 1,
      path: [row.level2, row.level3, row.level4, row.level5].filter(Boolean),
      requiredCredits: row.yqzdxf ?? null,
      earnedCredits: row.hdxf,
    }));
    if (!module) return { freshness: freshness('realtime'), modules };
    const selected = items[module - 1];
    if (!selected) throw new Error('修业模块不存在，请先查询模块列表');
    const details = await requestTeachingScript(
      CAMPUS_ORIGIN + '/xjyj/xsxyqk_ckDynamicGridData.html?doType=query&gnmkdm=N551225',
      teachingPost({ ...body, xfyqjd_id: selected.xfyqjd_id }, progressUrl),
    );
    const courses = readTeachingJson(details, z.object({ items: z.array(course) }));
    return {
      freshness: freshness('realtime'),
      ...modules[module - 1],
      courses: courses.items.map((row) => ({
        courseCode: row.kch,
        courseName: row.kcmc,
        credits: row.xf,
        status: row.xdzt ? (statuses[row.xdzt] ?? '状态码 ' + row.xdzt) : null,
        recommendedYear: row.jyxdxnmc,
        recommendedTerm: row.jyxdxqmc,
      })),
    };
  },
);

export const academicsCommands = {
  grades,
  grade_details: gradeDetails,
  gpa,
  study_progress: studyProgress,
  training_plan: trainingPlan,
  program_plans: programPlans,
  download_plan: downloadPlan,
  course_equivalences: courseEquivalences,
};
