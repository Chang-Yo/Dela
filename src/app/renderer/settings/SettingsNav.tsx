import {
  Archive,
  Bell,
  CirclePlay,
  Cpu,
  Database,
  Globe,
  IdCard,
  Info,
  Keyboard,
  Landmark,
  Palette,
  Server,
  Settings2,
  Terminal,
  WandSparkles,
  Workflow,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { views } from '../../views';
import { settingsSectionLabels, type SettingsSectionId } from '../../../modules/settings/contract';
import { navIcon, navRow, navSectionTitle } from '../navigation/nav-styles';

const hasCredentials = views.some((view) => Boolean(view.settings?.credentials));
const hasCampusPrefs = views.some((view) => Boolean(view.settings?.campusPrefs));

const sections: Array<{ id: SettingsSectionId; group: string; icon: LucideIcon }> = [
  { id: 'general', group: '通用', icon: Settings2 },
  { id: 'appearance', group: '通用', icon: Palette },
  { id: 'shortcuts', group: '通用', icon: Keyboard },
  { id: 'notifications', group: '通用', icon: Bell },
  { id: 'providers', group: 'Agent', icon: Cpu },
  { id: 'capabilities', group: 'Agent', icon: Wrench },
  { id: 'commands', group: 'Agent', icon: Terminal },
  { id: 'skills', group: 'Agent', icon: WandSparkles },
  { id: 'mcp', group: 'Agent', icon: Workflow },
  { id: 'connections', group: '校园服务', icon: IdCard },
  { id: 'campusPrefs', group: '校园服务', icon: Landmark },
  { id: 'workspaceStorage', group: '工作区', icon: Database },
  { id: 'remotes', group: '工作区', icon: Server },
  { id: 'archived', group: '工作区', icon: Archive },
  { id: 'browser', group: '工作区', icon: Globe },
  { id: 'demos', group: '关于', icon: CirclePlay },
  { id: 'about', group: '关于', icon: Info },
];

const sectionGroups = sections
  .filter(({ id }) => {
    if (id === 'connections') return hasCredentials;
    if (id === 'campusPrefs') return hasCampusPrefs;
    return true;
  })
  .reduce<Array<{ title: string; items: typeof sections }>>((groups, section) => {
    const last = groups.at(-1);
    if (last && last.title === section.group) last.items.push(section);
    else groups.push({ title: section.group, items: [section] });
    return groups;
  }, []);

type SettingsNavProps = {
  value: SettingsSectionId;
  onSectionChange: (section: SettingsSectionId) => void;
};

const revealSection = (node: HTMLButtonElement | null) =>
  node?.scrollIntoView({ block: 'nearest', inline: 'nearest' });

export function SettingsNav({ value, onSectionChange }: SettingsNavProps) {
  return (
    <nav
      aria-label="设置分区"
      className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overflow-x-hidden scroll-py-2 pt-1 md:-mr-0.5 md:scrollbar-gutter-stable"
    >
      {sectionGroups.map((group) => (
        <section className="grid shrink-0 gap-px" key={group.title}>
          <h2 className={navSectionTitle}>{group.title}</h2>
          {group.items.map(({ id, icon: Icon }) => {
            const active = value === id;
            return (
              <button
                aria-current={active ? 'page' : undefined}
                className={navRow(active)}
                key={id}
                onClick={() => onSectionChange(id)}
                ref={active ? revealSection : undefined}
                type="button"
              >
                <Icon className={navIcon(active)} strokeWidth={1.8} />
                <span className="truncate">{settingsSectionLabels[id]}</span>
              </button>
            );
          })}
        </section>
      ))}
    </nav>
  );
}
