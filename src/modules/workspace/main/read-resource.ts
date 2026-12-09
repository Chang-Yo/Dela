import { z } from 'zod';
import { workspaceEntryIdSchema } from '../contract';
import { workspaceFilePath } from './api';
import { readWorkspaceResource, type ResourceContent } from './resources';
import type { CommandDomain } from '../../../core/capabilities/commands';
import {
  resourceAddressGuide,
  resourceAddressSchema,
  resourceResolver,
  type ResourceResolver,
} from '../../../core/capabilities/resources';
import type { ResourceAddress } from '../../../core/protocol/workbench';
import { freshness, offset, toolError } from '../../../core/capabilities/domain-tools';

/** 保留业务层的中文提示，按资源读取工具的契约报告已识别的错误。 */
function refineReadError(error: unknown): unknown {
  const message = error instanceof Error ? error.message : '';
  if (message.includes('不存在') || message.includes('尚未同步'))
    return toolError('NOT_FOUND', 'Resource missing or unsynced.');
  return error;
}

export function documentHint(ref: ResourceAddress, title: string, format: string) {
  return {
    ref,
    title,
    format,
    readable: false,
    totalCharacters: null,
    nextOffset: null,
    hint: 'Pass ref unchanged to read_document.',
  };
}

export function readDocument(
  ref: ResourceAddress,
  content: ResourceContent,
  offset: number,
  limit: number,
) {
  const cached = freshness('cached');
  if (content.format === 'image' && content.bytes && content.mime) {
    return {
      ref,
      title: content.title,
      format: 'image',
      revision: content.revision ?? null,
      freshness: cached,
      pageImages: [{ page: 1 }],
      images: [
        {
          page: 1,
          dataUrl: `data:${content.mime};base64,${Buffer.from(content.bytes).toString('base64')}`,
        },
      ],
      note: 'Image attached.',
    };
  }
  if (content.text === undefined) return documentHint(ref, content.title, content.format);
  const text = content.text;
  return {
    ref,
    title: content.title,
    format: content.format,
    revision: content.revision ?? null,
    url: content.url,
    freshness: cached,
    text: text.slice(offset, offset + limit),
    readable: true,
    totalCharacters: text.length,
    nextOffset: offset + limit < text.length ? offset + limit : null,
  };
}

const readResourceSchema = z
  .object({
    ref: resourceAddressSchema,
    offset,
    limit: z.number().int().min(1).max(30000).default(12000),
  })
  .strict();

async function readResource(input: unknown) {
  const { ref, offset, limit } = readResourceSchema.parse(input);
  try {
    return await resourceResolver(ref.type).read(ref, offset, limit);
  } catch (error) {
    throw refineReadError(error);
  }
}

export const workspaceResourceResolver: ResourceResolver<{ type: 'workspace'; id: string }> = {
  schema: z.object({ type: z.literal('workspace'), id: workspaceEntryIdSchema }).strict(),
  description:
    '{"type":"workspace","id":"<entry ID or absolute path>"} — Local files and notes. Read remote files with remote file tools.',
  read: async (ref, offset, limit) =>
    readDocument(ref, await readWorkspaceResource(ref.id), offset, limit),
  path: (ref) => workspaceFilePath(ref.id),
};

export const resourceDomain = {
  name: 'resource',
  description: 'Read project files and registered resources by reference.',
  commands: {
    read_resource: {
      get description() {
        return `Read text or images by reference. Pass nextOffset as offset to continue. Use read_document for PDF and Office files. Supported references:\n${resourceAddressGuide()}`;
      },
      schema: readResourceSchema,
      execute: readResource,
    },
  },
} satisfies CommandDomain;
