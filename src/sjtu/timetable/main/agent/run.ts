import { serveBuiltinMcp } from '../../../../core/capabilities/mcp-server';
import { timetableMcp } from './index';

serveBuiltinMcp(timetableMcp);
