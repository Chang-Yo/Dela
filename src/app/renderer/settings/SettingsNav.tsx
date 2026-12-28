import {
  Archive,
  Bell,
  Blocks,
  Bot,
  BriefcaseBusiness,
  CirclePlay,
  Cloud,
  Globe,
  HardDrive,
  Info,
  KeyRound,
  Keyboard,
  Palette,
  Puzzle,
  ScrollText,
  ServerPlus,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
  type LucideIcon,
} from 'lucide-react';
import { settingsSectionLabels, type SettingsSectionId } from '../../../modules/settings/contract';
import { navIcon, navRow, navSectionTitle } from '../navigation/nav-styles';

const sections: Array<{ id: SettingsSectionId; group: string; icon: LucideIcon }> = [
  { id: 'general', group: '通用', icon: SlidersHorizontal },
  { id: 'browser', group: '通用', icon: Globe },
  { id: 'appearance', group: '通用', icon: Palette },
  { id: 'shortcuts', group: '通用', icon: Keyboard },
  { id: 'notifications', group: '通用', icon: Bell },
  { id: 'storage', group: '通用', icon: HardDrive },
  { id: 'connections', group: '通用', icon: KeyRound },
  { id: 'providers', group: 'Agent', icon: Bot },
  { id: 'capabilities', group: 'Agent', icon: Blocks },
  { id: 'commands', group: 'Agent', icon: Terminal },
  { id: 'skills', group: 'Agent', icon: Puzzle },
  { id: 'mcp', group: 'Agent', icon: ServerPlus },
  { id: 'workspace', group: '工作区', icon: BriefcaseBusiness },
  { id: 'remotes', group: '工作区', icon: Cloud },
  { id: 'archived', group: '工作区', icon: Archive },
  { id: 'about', group: '其他', icon: Info },
  { id: 'demos', group: '其他', icon: CirclePlay },
  { id: 'privacy', group: '其他', icon: ShieldCheck },
  { id: 'terms', group: '其他', icon: ScrollText },
];

const sectionGroups = sections.reduce<Array<{ title: string; items: typeof sections }>>(
  (groups, section) => {
    const last = groups.at(-1);
    if (last && last.title === section.group) last.items.push(section);
    else groups.push({ title: section.group, items: [section] });
    return groups;
  },
  [],
);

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
