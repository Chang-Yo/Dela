import { isDeepStrictEqual } from 'node:util';
import type { JsonObject } from '@earendil-works/pi-ai';
import { isJsonObject } from '@dela-agent/platform/config-files';
import { resolveSchemaRef } from '../ptc/tool-sdk';

const MAX_DEPTH = 128;
const MAX_WORK = 200_000;
const MAX_JSON_STRING = 256 * 1024;
const MAX_NUM_LEN = 400;
const invalid = Symbol('invalid');
const forbidden = new Set(['__proto__', 'constructor', 'prototype']);

function normalizeDecimal(text: string): string {
  const [mantissa, exponent = '0'] = text.replace(/^-/, '').split(/[eE]/);
  const [whole, fraction = ''] = mantissa!.split('.');
  const digits = (whole + fraction).replace(/^0+/, '');
  if (!digits) return '0';
  const significant = digits.replace(/0+$/, '');
  const power = Number(exponent) - fraction.length + digits.length - significant.length;
  return `${text.startsWith('-') ? '-' : ''}${significant}e${power}`;
}

function parseNumber(text: string) {
  if (text.length > MAX_NUM_LEN || !/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text))
    return invalid;
  const n = Number(text);
  return Number.isFinite(n) && normalizeDecimal(text) === normalizeDecimal(String(n)) ? n : invalid;
}

export function assertSafeJsonNumbers(value: unknown): void {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))
      throw new Error(
        'Expected a finite number within safe integer precision. Pass large IDs as strings.',
      );
  } else if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) assertSafeJsonNumbers(item);
  }
}

export function parseArgumentJson(text: string): unknown {
  if (Buffer.byteLength(text) > MAX_JSON_STRING) throw new Error('JSON arguments exceed 256 KiB.');
  return JSON.parse(text, (key, value: unknown, context?: { source: string }) => {
    if (forbidden.has(key)) throw new Error(`Unsafe argument key: ${key}`);
    if (typeof value === 'number' && context && parseNumber(context.source) === invalid) {
      throw new Error('JSON number would lose precision.');
    }
    return value;
  });
}

function matchesType(type: unknown, value: unknown): boolean {
  if (type === 'integer') return Number.isInteger(value);
  if (type === 'array') return Array.isArray(value);
  if (type === 'object') return isJsonObject(value);
  if (type === 'null') return value === null;
  return type === typeof value;
}

function convert(types: unknown[], value: unknown): unknown {
  if (typeof value === 'string') {
    if (types.includes('boolean') && (value === 'true' || value === 'false'))
      return value === 'true';
    if (types.includes('number') || types.includes('integer')) {
      const n = parseNumber(value);
      if (n !== invalid && (!Number.isInteger(n) || Number.isSafeInteger(n))) return n;
    }
    if ((types.includes('array') || types.includes('object')) && /^\s*[[{]/.test(value)) {
      try {
        return parseArgumentJson(value);
      } catch {
        return invalid;
      }
    }
  }
  if (
    types.includes('array') &&
    isJsonObject(value) &&
    Object.keys(value).length === 1 &&
    Object.hasOwn(value, 'item')
  ) {
    return Array.isArray(value.item) ? value.item : [value.item];
  }
  return invalid;
}

export function coerceToolArguments(
  schema: unknown,
  rawArgs: unknown,
): {
  value: JsonObject;
  coerced: boolean;
} {
  let work = 0;
  function visit(node: unknown, input: unknown, depth: number): unknown {
    if (typeof input === 'number') assertSafeJsonNumbers(input);
    if (++work > MAX_WORK || depth > MAX_DEPTH)
      throw new Error('Tool argument complexity limit exceeded.');
    if (node === false) return invalid;
    const rule = isJsonObject(node) ? node : {};
    if (typeof rule.$ref === 'string' && isJsonObject(schema)) {
      const target = resolveSchemaRef(rule.$ref, schema);
      return target === undefined ? invalid : visit(target, input, depth + 1);
    }

    let value = input;
    const variants = rule.anyOf ?? rule.oneOf;
    if (Array.isArray(variants)) {
      let unchanged = 0;
      let changed = 0;
      for (const variant of variants) {
        const result = visit(variant, input, depth + 1);
        if (result === invalid) continue;
        if (result === input) unchanged++;
        else {
          value = result;
          changed++;
        }
      }
      if (unchanged) {
        if (rule.oneOf && unchanged > 1) return invalid;
        value = input;
      } else if (changed !== 1) return invalid;
    }

    if (Array.isArray(rule.allOf)) {
      for (const part of rule.allOf) {
        value = visit(part, value, depth + 1);
        if (value === invalid) return invalid;
      }
    }

    if (rule.type !== undefined) {
      const types = Array.isArray(rule.type) ? rule.type : [rule.type];
      if (!types.some((type) => matchesType(type, value))) {
        value = convert(types, value);
        if (!types.some((type) => matchesType(type, value))) return invalid;
      }
    }

    if (Array.isArray(value)) {
      if (
        (typeof rule.minItems === 'number' && value.length < rule.minItems) ||
        (typeof rule.maxItems === 'number' && value.length > rule.maxItems)
      )
        return invalid;
      let copy: unknown[] | undefined;
      for (let i = 0; i < value.length; i++) {
        const item = visit(
          Array.isArray(rule.items) ? rule.items[i] : rule.items,
          value[i],
          depth + 1,
        );
        if (item === invalid) return invalid;
        if (item !== value[i]) (copy ??= value.slice())[i] = item;
      }
      value = copy ?? value;
    } else if (isJsonObject(value)) {
      const prototype = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null) return invalid;
      if (Array.isArray(rule.required)) {
        for (const key of rule.required) if (!Object.hasOwn(value, key)) return invalid;
      }
      const fields = isJsonObject(rule.properties) ? rule.properties : {};
      let copy: Record<string, unknown> | undefined;
      for (const [key, original] of Object.entries(value)) {
        if (forbidden.has(key)) throw new Error(`Unsafe argument key: ${key}`);
        const field = Object.hasOwn(fields, key) ? fields[key] : rule.additionalProperties;
        const item = visit(field, original, depth + 1);
        if (item === invalid) return invalid;
        if (item !== original) (copy ??= { ...value })[key] = item;
      }
      value = copy ?? value;
    } else if (typeof value === 'number') {
      if (
        (typeof rule.minimum === 'number' && value < rule.minimum) ||
        (typeof rule.maximum === 'number' && value > rule.maximum)
      )
        return invalid;
    } else if (typeof value === 'string') {
      if (
        (typeof rule.minLength === 'number' && [...value].length < rule.minLength) ||
        (typeof rule.maxLength === 'number' && [...value].length > rule.maxLength) ||
        (typeof rule.pattern === 'string' && !new RegExp(rule.pattern, 'u').test(value))
      )
        return invalid;
    }
    if (Object.hasOwn(rule, 'const') && !isDeepStrictEqual(rule.const, value)) return invalid;
    if (Array.isArray(rule.enum) && !rule.enum.some((v) => isDeepStrictEqual(v, value)))
      return invalid;
    return value;
  }

  const value = visit(schema, rawArgs, 0);
  if (!isJsonObject(value))
    throw new Error('Expected an object matching the tool schema without lossy conversions.');
  return { value: value as JsonObject, coerced: value !== rawArgs };
}
