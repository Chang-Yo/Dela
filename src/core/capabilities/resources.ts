// 资源地址注册表：每种地址由登记它的模块给出格式、说明与读取方式，core 不认识具体来源。
import { z } from 'zod';
import type { ResourceAddress } from '../protocol/workbench';

export interface ResourceResolver<Address extends ResourceAddress = ResourceAddress> {
  schema: z.ZodType<Address>;
  /** 同一来源也包含页面时，文件工具只接受其中的文件。 */
  fileSchema?: z.ZodType<Address>;
  description: string;
  read(address: Address, offset: number, limit: number): Promise<unknown>;
  path?(address: Address): Promise<string>;
  withFile?<T>(address: Address, consume: (path: string) => Promise<T> | T): Promise<T>;
}

const resolvers = new Map<string, ResourceResolver>();

export function registerResourceResolver<Address extends ResourceAddress>(
  type: Address['type'],
  resolver: ResourceResolver<Address>,
): void {
  resolvers.set(type, resolver as unknown as ResourceResolver);
}

export function resourceResolver(type: string): ResourceResolver {
  const resolver = resolvers.get(type);
  if (!resolver) throw new Error(`无法读取 ${type} 类型的资源：对应的功能在当前版本中未启用`);
  return resolver;
}

export async function withResourceFile<T>(
  source: ResourceAddress,
  consume: (path: string) => Promise<T> | T,
): Promise<T> {
  const resolver = resourceResolver(source.type);
  if (resolver.path) return consume(await resolver.path(source));
  if (!resolver.withFile) throw new Error('该资源没有对应的文件');
  return resolver.withFile(source, consume);
}

function addressSchema(filesOnly: boolean) {
  const schemas = [...resolvers.values()]
    .filter((resolver) => !filesOnly || resolver.path || resolver.withFile)
    .map((resolver) =>
      filesOnly && resolver.fileSchema
        ? resolver.fileSchema
        : resolver.schema.describe(resolver.description),
    );
  if (!schemas.length) return z.never();
  return schemas.length === 1 ? schemas[0]! : z.union(schemas);
}

// 模块全部注册后，首次生成工具参数或解析输入时再收集地址。
export const resourceAddressSchema = z.lazy(() => addressSchema(false));
export const fileAddressSchema = z.lazy(() => addressSchema(true));
