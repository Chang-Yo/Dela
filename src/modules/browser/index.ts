// 浏览器：工作台里的网页标签。网页用独立分区与沙箱，不接触应用的会话、校园登录与 preload。
import { defineModule } from '../../app/module';
import { implement } from '../../core/protocol/contract';
import { readSetting, writeSetting } from '../settings';
import { browserContract, searchEngineDefault, searchEngineSchema } from './contract';
import { browserSession } from './main/pages';

export { attachBrowserPages } from './main/pages';

const searchEngineKey = 'browser-search-engine';

export const browserModule = defineModule({
  id: 'browser',
  ipc: implement(browserContract, {
    searchEngine: () =>
      searchEngineSchema.catch(searchEngineDefault).parse(readSetting(searchEngineKey)),
    setSearchEngine: (engine) => {
      writeSetting(searchEngineKey, engine);
      return engine;
    },
    clearData: () => browserSession().clearData(),
  }),
});
