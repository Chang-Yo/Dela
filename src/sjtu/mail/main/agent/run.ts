import { serveBuiltinMcp } from '../../../../core/capabilities/mcp-server';
import { mailMcp } from './index';

serveBuiltinMcp(mailMcp);
