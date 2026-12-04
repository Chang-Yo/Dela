import { defineModule } from '../../app/module';
import { implement } from '../../core/protocol/contract';
import { registerNoticeSource } from '../../modules/notifications';
import { shsmuJwcContract } from './contract';
import { shsmuJwcSchema } from './data/schema';
import {
  getShsmuJwcNotice,
  listShsmuJwcNotices,
  refreshShsmuJwc,
  shsmuJwcNoticeSource,
} from './main/jwc';

export const shsmuJwcModule = defineModule({
  id: 'shsmu-jwc',
  schema: shsmuJwcSchema,
  ipc: implement(shsmuJwcContract, {
    list: async (input) => {
      if (input?.refresh) await refreshShsmuJwc(true);
      return listShsmuJwcNotices();
    },
    notice: ({ url }) => getShsmuJwcNotice(url),
  }),
  register() {
    registerNoticeSource(shsmuJwcNoticeSource);
  },
});
