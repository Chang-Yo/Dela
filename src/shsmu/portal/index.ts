import { shell } from 'electron';
import { defineModule } from '../../app/module';
import { implement } from '../../core/protocol/contract';
import { shsmuPortalContract } from './contract';
import { findShsmuLink, SHSMU_LINKS } from './main/links';

export const shsmuPortalModule = defineModule({
  id: 'shsmu-portal',
  ipc: implement(shsmuPortalContract, {
    list: () => SHSMU_LINKS,
    open: async ({ id }) => {
      const link = findShsmuLink(id);
      if (!link) return { ok: false, error: '未知的交医服务入口' };
      await shell.openExternal(link.url);
      return { ok: true };
    },
  }),
});
