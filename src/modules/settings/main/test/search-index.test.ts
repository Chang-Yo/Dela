import { expect, it } from 'vitest';
import { registerSettingsSearch, settingsSectionsMatching } from '../search-index';

it('matches the section of a registered item by its keyword', () => {
  expect(settingsSectionsMatching('registry-probe')).toEqual([]);
  registerSettingsSearch({
    id: 'probe',
    section: 'connections',
    title: 'Probe',
    keywords: ['registry-probe'],
  });
  expect(settingsSectionsMatching('registry-probe')).toEqual(['connections']);
});

it('右键菜单开关可通过中文关键词搜到通用分区', () => {
  expect(settingsSectionsMatching('右键菜单')).toEqual(['general']);
  expect(settingsSectionsMatching('explorer')).toEqual(['general']);
});
