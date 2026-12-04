import type { ShsmuPortalLink } from '../contract';

// 只收录已在公网验证过的入口；数据库类入口需要校内网或交医 VPN。
export const SHSMU_LINKS: ShsmuPortalLink[] = [
  {
    id: 'portal',
    title: '交医门户',
    description: '统一身份认证后的个人事务入口',
    url: 'https://my.shsmu.edu.cn/',
  },
  {
    id: 'jwstu',
    title: '教学信息系统',
    description: '课表、考试与成绩的教务系统学生端',
    url: 'https://jwstu.shsmu.edu.cn/',
  },
  {
    id: 'jwc',
    title: '教务处公告',
    description: '教务通知、选课与学籍办理信息',
    url: 'https://www.shsmu.edu.cn/jwc/',
  },
  {
    id: 'calendar',
    title: '学年校历',
    description: '各学年教学工作日程（PDF 附件）',
    url: 'https://www.shsmu.edu.cn/jwc/xsfw/xnxl.htm',
  },
  {
    id: 'oc',
    title: '交医智课堂',
    description: '课程资源与在线教学平台',
    url: 'https://oc.shsmu.edu.cn/',
  },
  {
    id: 'mail',
    title: '医学院邮箱',
    description: '@shsmu.edu.cn 邮箱网页版',
    url: 'http://mail.shsmu.edu.cn/',
  },
  {
    id: 'library',
    title: '医学院图书馆',
    description: '馆藏检索、借阅与开放时间',
    url: 'https://www.shsmu.edu.cn/lib/',
  },
  {
    id: 'library-resource',
    title: '图书馆数据库',
    description: '电子期刊与数据库导航，需校内网或交医 VPN',
    url: 'https://libresource.shsmu.edu.cn/next',
  },
  {
    id: 'library-find',
    title: '馆藏发现系统',
    description: '一站式检索纸本与电子馆藏',
    url: 'https://findshsmu.libsp.cn/',
  },
];

export function findShsmuLink(id: string): ShsmuPortalLink | undefined {
  return SHSMU_LINKS.find((link) => link.id === id);
}
