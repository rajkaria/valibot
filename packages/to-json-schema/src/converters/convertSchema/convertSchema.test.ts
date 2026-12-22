import * as v from 'valibot';
import { describe, expect, test, vi } from 'vitest';
import { toJsonSchema } from '../../functions/toJsonSchema/toJsonSchema.ts';
import { ReferenceMap } from '../../utils/index.ts';
import { createContext } from '../../vitest/index.ts';
import { convertSchema } from './convertSchema.ts';

console.warn = vi.fn();

describe('convertSchema', () => {
  describe('definitions', () => {
    test('should convert schema using definitions', () => {
      const schema = v.string();
      expect(
        convertSchema(
          {},
          schema,
          undefined,
          createContext({
            definitions: { foo: { type: 'string' } },
            referenceMap: new ReferenceMap().set(schema, 'foo'),
          })
        )
      ).toStrictEqual({
        $ref: '#/$defs/foo',
      });
    });

    test('should encode definition key as JSON Pointer in reference', () => {
      const schema = v.string();
      expect(
        convertSchema(
          {},
          schema,
          undefined,
          createContext({
            definitions: { 'Shared/User~': { type: 'string' } },
            referenceMap: new ReferenceMap().set(schema, 'Shared/User~'),
          })
        )
      ).toStrictEqual({
        $ref: '#/$defs/Shared~1User~0',
      });
    });

    test('should skip definition if specified', () => {
      const stringSchema = v.string();
      expect(
        convertSchema(
          {},
          stringSchema,
          undefined,
          createContext({
            definitions: { foo: { type: 'string' } },
            referenceMap: new ReferenceMap().set(stringSchema, 'foo'),
          }),
          true
        )
      ).toStrictEqual({
        type: 'string',
      });
    });

    test('should not skip definition if specified', () => {
      const stringSchema = v.string();
      expect(
        convertSchema(
          {},
          stringSchema,
          undefined,
          createContext({
            definitions: { foo: { type: 'string' } },
            referenceMap: new ReferenceMap().set(stringSchema, 'foo'),
          }),
          false
        )
      ).toStrictEqual({
        $ref: '#/$defs/foo',
      });
    });

    test('should skip only root definition of nested schema if specified', () => {
      const stringSchema = v.string();
      const arraySchema = v.array(stringSchema);
      const definitions = {
        string: { type: 'string' },
        array: {
          type: 'array',
          items: { $ref: '#/$defs/string' },
        },
      } as const;
      const referenceMap = new ReferenceMap()
        .set(stringSchema, 'string')
        .set(arraySchema, 'array');
      expect(
        convertSchema(
          {},
          arraySchema,
          undefined,
          createContext({ definitions, referenceMap }),
          true
        )
      ).toStrictEqual({
        type: 'array',
        items: { $ref: '#/$defs/string' },
      });
    });

    test('should override reference ID if specified', () => {
      const foo = v.string();
      const bar = v.number();
      const schema = v.object({ foo, bar });
      expect(
        convertSchema(
          {},
          schema,
          {
            overrideRef({ referenceId }) {
              if (referenceId === 'bar') {
                return '#/$custom/reference';
              }
            },
          },
          createContext({
            definitions: { foo: { type: 'string' }, bar: { type: 'number' } },
            referenceMap: new ReferenceMap().set(foo, 'foo').set(bar, 'bar'),
          })
        )
      ).toStrictEqual({
        type: 'object',
        properties: {
          foo: { $ref: '#/$defs/foo' },
          bar: { $ref: '#/$custom/reference' },
        },
        required: ['foo', 'bar'],
      });
    });
  });

  describe('schema with pipe', () => {
    test('should convert pipe items', () => {
      expect(
        convertSchema(
          {},
          v.pipe(v.string(), v.email(), v.description('foo')),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'string',
        format: 'email',
        description: 'foo',
      });
    });

    test('should convert domain pipe items', () => {
      expect(
        convertSchema(
          {},
          v.pipe(v.string(), v.domain(), v.description('foo')),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'string',
        pattern: v.DOMAIN_REGEX.source,
        description: 'foo',
      });
    });

    test('should convert pipe schema in definitions', () => {
      const schema = v.string();
      expect(
        convertSchema(
          {},
          v.pipe(schema, v.email(), v.description('foo')),
          undefined,
          createContext({
            definitions: { foo: { type: 'string' } },
            referenceMap: new ReferenceMap().set(schema, 'foo'),
          })
        )
      ).toStrictEqual({
        type: 'string',
        format: 'email',
        description: 'foo',
      });
    });

    test('should throw error for multiple schemas in pipe', () => {
      const schema = v.pipe(
        v.nullable(v.string()),
        v.string(),
        v.description('foo')
      );
      const error =
        'Set the "typeMode" config to "input" or "output" to convert pipelines with multiple schemas.';
      expect(() =>
        convertSchema({}, schema, undefined, createContext())
      ).toThrowError(error);
      expect(() =>
        convertSchema({}, schema, { errorMode: 'throw' }, createContext())
      ).toThrowError(error);
      expect(() =>
        convertSchema({}, schema, { typeMode: 'ignore' }, createContext())
      ).toThrowError(error);
    });

    test('should warn error for multiple schemas in pipe', () => {
      const schema = v.pipe(
        v.nullable(v.string()),
        v.string(),
        v.description('foo')
      );
      const error =
        'Set the "typeMode" config to "input" or "output" to convert pipelines with multiple schemas.';
      expect(
        convertSchema({}, schema, { errorMode: 'warn' }, createContext())
      ).toStrictEqual({
        anyOf: [{ type: 'string' }, { type: 'null' }],
        type: 'string',
        description: 'foo',
      });
      expect(console.warn).toHaveBeenLastCalledWith(error);
      expect(
        convertSchema(
          {},
          schema,
          { errorMode: 'warn', typeMode: 'ignore' },
          createContext()
        )
      ).toStrictEqual({
        anyOf: [{ type: 'string' }, { type: 'null' }],
        type: 'string',
        description: 'foo',
      });
      expect(console.warn).toHaveBeenLastCalledWith(error);
    });

    // Hint: This schema is intentionally complex to test the conversion of nested pipelines
    const inputOutputSchema = v.pipe(
      v.pipe(
        v.pipe(v.string(), v.nonEmpty()),
        v.decimal(),
        v.transform(Number),
        v.pipe(v.number(), v.minValue(0))
      ),
      v.maxValue(100)
    );

    test('should convert only input type of pipeline', () => {
      expect(
        convertSchema(
          {},
          // @ts-expect-error
          inputOutputSchema,
          { typeMode: 'input' },
          createContext()
        )
      ).toStrictEqual({
        type: 'string',
        minLength: 1,
        pattern: '^[+-]?(?:\\d*\\.)?\\d+(?:[eE][+-]?\\d+)?$',
      });
    });

    test('should stop input conversion before parse boolean action', () => {
      expect(
        convertSchema(
          {},
          v.pipe(v.string(), v.nonEmpty(), v.parseBoolean(), v.value(true)),
          { typeMode: 'input' },
          createContext()
        )
      ).toStrictEqual({
        type: 'string',
        minLength: 1,
      });
    });

    test('should stop input conversion before map items action', () => {
      expect(
        convertSchema(
          {},
          v.pipe(
            v.array(v.string()),
            v.minLength(1),
            v.mapItems(Number),
            v.maxLength(5)
          ),
          { typeMode: 'input' },
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: { type: 'string' },
        minItems: 1,
      });
    });

    test('should stop input conversion before trim action', () => {
      expect(
        convertSchema(
          {},
          v.pipe(v.string(), v.nonEmpty(), v.trim(), v.maxLength(3)),
          { typeMode: 'input' },
          createContext()
        )
      ).toStrictEqual({ type: 'string', minLength: 1 });
    });

    test('should stop input conversion before trim start action', () => {
      expect(
        convertSchema(
          {},
          v.pipe(v.string(), v.nonEmpty(), v.trimStart(), v.minLength(2)),
          { typeMode: 'input' },
          createContext()
        )
      ).toStrictEqual({ type: 'string', minLength: 1 });
    });

    test('should stop input conversion before trim end action', () => {
      expect(
        convertSchema(
          {},
          v.pipe(v.string(), v.nonEmpty(), v.trimEnd(), v.minLength(2)),
          { typeMode: 'input' },
          createContext()
        )
      ).toStrictEqual({ type: 'string', minLength: 1 });
    });

    test('should stop input conversion before to lower case action', () => {
      expect(
        convertSchema(
          {},
          v.pipe(
            v.string(),
            v.nonEmpty(),
            v.toLowerCase(),
            v.regex(/^[a-z]+$/)
          ),
          { typeMode: 'input' },
          createContext()
        )
      ).toStrictEqual({ type: 'string', minLength: 1 });
    });

    test('should stop input conversion before to upper case action', () => {
      expect(
        convertSchema(
          {},
          v.pipe(
            v.string(),
            v.nonEmpty(),
            v.toUpperCase(),
            v.regex(/^[A-Z]+$/)
          ),
          { typeMode: 'input' },
          createContext()
        )
      ).toStrictEqual({ type: 'string', minLength: 1 });
    });

    test('should stop input conversion before to camel case action', () => {
      expect(
        convertSchema(
          {},
          v.pipe(v.string(), v.nonEmpty(), v.toCamelCase(), v.slug()),
          { typeMode: 'input' },
          createContext()
        )
      ).toStrictEqual({ type: 'string', minLength: 1 });
    });

    test('should stop input conversion before to kebab case action', () => {
      expect(
        convertSchema(
          {},
          v.pipe(v.string(), v.nonEmpty(), v.toKebabCase(), v.slug()),
          { typeMode: 'input' },
          createContext()
        )
      ).toStrictEqual({ type: 'string', minLength: 1 });
    });

    test('should stop input conversion before to pascal case action', () => {
      expect(
        convertSchema(
          {},
          v.pipe(v.string(), v.nonEmpty(), v.toPascalCase(), v.slug()),
          { typeMode: 'input' },
          createContext()
        )
      ).toStrictEqual({ type: 'string', minLength: 1 });
    });

    test('should stop input conversion before to snake case action', () => {
      expect(
        convertSchema(
          {},
          v.pipe(v.string(), v.nonEmpty(), v.toSnakeCase(), v.slug()),
          { typeMode: 'input' },
          createContext()
        )
      ).toStrictEqual({ type: 'string', minLength: 1 });
    });

    test('should stop input conversion before normalize action', () => {
      expect(
        convertSchema(
          {},
          v.pipe(v.string(), v.nonEmpty(), v.normalize('NFC'), v.length(1)),
          { typeMode: 'input' },
          createContext()
        )
      ).toStrictEqual({ type: 'string', minLength: 1 });
    });

    test('should stop input conversion before filter items action', () => {
      expect(
        convertSchema(
          {},
          v.pipe(
            v.array(v.number()),
            v.minLength(1),
            v.filterItems((value) => value > 0),
            v.maxLength(1)
          ),
          { typeMode: 'input' },
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: { type: 'number' },
        minItems: 1,
      });
    });

    test('should stop input conversion before to min value action', () => {
      expect(
        convertSchema(
          {},
          v.pipe(v.number(), v.toMinValue(0), v.minValue(0)),
          { typeMode: 'input' },
          createContext()
        )
      ).toStrictEqual({ type: 'number' });
    });

    test('should stop input conversion before to max value action', () => {
      expect(
        convertSchema(
          {},
          v.pipe(v.number(), v.toMaxValue(10), v.maxValue(10)),
          { typeMode: 'input' },
          createContext()
        )
      ).toStrictEqual({ type: 'number' });
    });

    test('should convert only output type of pipeline', () => {
      expect(
        convertSchema(
          {},
          // @ts-expect-error
          inputOutputSchema,
          { typeMode: 'output' },
          createContext()
        )
      ).toStrictEqual({
        type: 'number',
        minimum: 0,
        maximum: 100,
      });
    });
  });

  describe('primitive schemas', () => {
    test('should convert boolean schema', () => {
      expect(
        convertSchema({}, v.boolean(), undefined, createContext())
      ).toStrictEqual({
        type: 'boolean',
      });
    });

    test('should convert null schema', () => {
      expect(
        convertSchema({}, v.null(), undefined, createContext())
      ).toStrictEqual({
        type: 'null',
      });
    });

    test('should convert null schema for openapi-3.0', () => {
      expect(
        convertSchema({}, v.null_(), { target: 'openapi-3.0' }, createContext())
      ).toStrictEqual({
        enum: [null],
      });
    });

    test('should convert number schema', () => {
      expect(
        convertSchema({}, v.number(), undefined, createContext())
      ).toStrictEqual({
        type: 'number',
      });
    });

    test('should convert string schema', () => {
      expect(
        convertSchema({}, v.string(), undefined, createContext())
      ).toStrictEqual({
        type: 'string',
      });
    });
  });

  describe('complex schemas', () => {
    test('should convert array schema', () => {
      expect(
        convertSchema({}, v.array(v.number()), undefined, createContext())
      ).toStrictEqual({
        type: 'array',
        items: { type: 'number' },
      });
    });

    test('should convert tuple schema', () => {
      expect(
        convertSchema(
          {},
          v.tuple([v.number(), v.string()]),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: [{ type: 'number' }, { type: 'string' }],
        minItems: 2,
      });
    });

    test('should convert tuple schema for draft-2020-12', () => {
      expect(
        convertSchema(
          {},
          v.tuple([v.string(), v.number()]),
          { target: 'draft-2020-12' },
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        prefixItems: [{ type: 'string' }, { type: 'number' }],
        minItems: 2,
      });
    });

    test('should convert tuple schema for openapi-3.0', () => {
      expect(
        convertSchema(
          {},
          v.tuple([v.string(), v.number()]),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: {
          anyOf: [{ type: 'string' }, { type: 'number' }],
        },
        minItems: 2,
      });
    });

    test('should not require optional items at the end of tuple schema', () => {
      expect(
        convertSchema(
          {},
          v.tuple([v.string(), v.optional(v.number()), v.nullish(v.boolean())]),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: [
          { type: 'string' },
          { type: 'number' },
          { anyOf: [{ type: 'boolean' }, { type: 'null' }] },
        ],
        minItems: 1,
      });
      expect(
        convertSchema(
          {},
          v.strictTuple([v.optional(v.string()), v.number()]),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: [{ type: 'string' }, { type: 'number' }],
        minItems: 2,
        additionalItems: false,
      });
      expect(
        convertSchema(
          {},
          v.tuple([
            v.string(),
            v.exactOptional(v.number()),
            v.undefinedable(v.boolean()),
          ]),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }],
        minItems: 3,
      });
    });

    test('should not require optional items at the end of tuple schema for draft-2020-12', () => {
      expect(
        convertSchema(
          {},
          v.tupleWithRest([v.string(), v.optional(v.number())], v.boolean()),
          { target: 'draft-2020-12' },
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        prefixItems: [{ type: 'string' }, { type: 'number' }],
        minItems: 1,
        items: { type: 'boolean' },
      });
    });

    test('should not require optional items at the end of tuple schema for openapi-3.0', () => {
      expect(
        convertSchema(
          {},
          v.looseTuple([v.string(), v.optional(v.number())]),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: {
          anyOf: [{ type: 'string' }, { type: 'number' }],
        },
        minItems: 1,
      });
    });

    test('should convert tuple with rest schema', () => {
      expect(
        convertSchema(
          {},
          v.tupleWithRest([v.number(), v.string()], v.boolean()),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: [{ type: 'number' }, { type: 'string' }],
        minItems: 2,
        additionalItems: { type: 'boolean' },
      });
    });

    test('should convert tuple with rest schema for draft-2020-12', () => {
      expect(
        convertSchema(
          {},
          v.tupleWithRest([v.string()], v.number()),
          { target: 'draft-2020-12' },
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        prefixItems: [{ type: 'string' }],
        minItems: 1,
        items: { type: 'number' },
      });
    });

    test('should convert tuple with rest schema for openapi-3.0', () => {
      expect(
        convertSchema(
          {},
          v.tupleWithRest([v.string()], v.number()),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: {
          anyOf: [{ type: 'string' }, { type: 'number' }],
        },
        minItems: 1,
      });
    });

    test('should convert loose tuple schema', () => {
      expect(
        convertSchema(
          {},
          v.looseTuple([v.number(), v.string()]),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: [{ type: 'number' }, { type: 'string' }],
        minItems: 2,
      });
    });

    test('should convert loose tuple schema for draft-2020-12', () => {
      expect(
        convertSchema(
          {},
          v.looseTuple([v.string(), v.number()]),
          { target: 'draft-2020-12' },
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        prefixItems: [{ type: 'string' }, { type: 'number' }],
        minItems: 2,
      });
    });

    test('should convert loose tuple schema for openapi-3.0', () => {
      expect(
        convertSchema(
          {},
          v.looseTuple([v.string(), v.number()]),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: {
          anyOf: [{ type: 'string' }, { type: 'number' }],
        },
        minItems: 2,
      });
    });

    test('should convert strict tuple schema', () => {
      expect(
        convertSchema(
          {},
          v.strictTuple([v.number(), v.string()]),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: [{ type: 'number' }, { type: 'string' }],
        minItems: 2,
        additionalItems: false,
      });
    });

    test('should convert strict tuple schema for draft-2020-12', () => {
      expect(
        convertSchema(
          {},
          v.strictTuple([v.string(), v.boolean()]),
          { target: 'draft-2020-12' },
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        prefixItems: [{ type: 'string' }, { type: 'boolean' }],
        minItems: 2,
        items: false,
      });
    });

    test('should convert strict tuple schema for openapi-3.0', () => {
      expect(
        convertSchema(
          {},
          v.strictTuple([v.string(), v.boolean()]),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: {
          anyOf: [{ type: 'string' }, { type: 'boolean' }],
        },
        minItems: 2,
        maxItems: 2,
      });
    });

    test('should convert empty tuple schemas', () => {
      expect(
        convertSchema({}, v.tuple([]), undefined, createContext())
      ).toStrictEqual({
        type: 'array',
      });
      expect(
        convertSchema({}, v.looseTuple([]), undefined, createContext())
      ).toStrictEqual({
        type: 'array',
      });
      expect(
        convertSchema({}, v.strictTuple([]), undefined, createContext())
      ).toStrictEqual({
        type: 'array',
        maxItems: 0,
      });
      expect(
        convertSchema(
          {},
          v.tupleWithRest([], v.string()),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: { type: 'string' },
      });
    });

    test('should convert empty tuple schemas for draft-2020-12', () => {
      expect(
        convertSchema(
          {},
          v.tuple([]),
          { target: 'draft-2020-12' },
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
      });
      expect(
        convertSchema(
          {},
          v.looseTuple([]),
          { target: 'draft-2020-12' },
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
      });
      expect(
        convertSchema(
          {},
          v.strictTuple([]),
          { target: 'draft-2020-12' },
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: false,
      });
      expect(
        convertSchema(
          {},
          v.tupleWithRest([], v.string()),
          { target: 'draft-2020-12' },
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: { type: 'string' },
      });
    });

    test('should convert empty tuple schemas for openapi-3.0', () => {
      expect(
        convertSchema(
          {},
          v.tuple([]),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: {},
        maxItems: 0,
      });
      expect(
        convertSchema(
          {},
          v.looseTuple([]),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: {},
      });
      expect(
        convertSchema(
          {},
          v.strictTuple([]),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: {},
        maxItems: 0,
      });
      expect(
        convertSchema(
          {},
          v.tupleWithRest([], v.string()),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        type: 'array',
        items: { type: 'string' },
      });
    });

    test('should convert object schema', () => {
      expect(
        convertSchema(
          {},
          v.object({
            key1: v.string(),
            key2: v.optional(v.string()),
            key3: v.boolean(),
            key4: v.exactOptional(v.boolean()),
            key5: v.number(),
            key6: v.nullish(v.number()),
          }),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'object',
        properties: {
          key1: { type: 'string' },
          key2: { type: 'string' },
          key3: { type: 'boolean' },
          key4: { type: 'boolean' },
          key5: { type: 'number' },
          key6: { anyOf: [{ type: 'number' }, { type: 'null' }] },
        },
        required: ['key1', 'key3', 'key5'],
      });
    });

    test('should convert object with rest schema', () => {
      expect(
        convertSchema(
          {},
          v.objectWithRest(
            {
              key1: v.string(),
              key2: v.optional(v.string()),
              key3: v.boolean(),
              key4: v.exactOptional(v.boolean()),
              key5: v.number(),
              key6: v.nullish(v.number()),
            },
            v.number()
          ),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'object',
        properties: {
          key1: { type: 'string' },
          key2: { type: 'string' },
          key3: { type: 'boolean' },
          key4: { type: 'boolean' },
          key5: { type: 'number' },
          key6: { anyOf: [{ type: 'number' }, { type: 'null' }] },
        },
        required: ['key1', 'key3', 'key5'],
        additionalProperties: { type: 'number' },
      });
    });

    test('should convert loose object schema', () => {
      expect(
        convertSchema(
          {},
          v.looseObject({
            key1: v.string(),
            key2: v.optional(v.string()),
            key3: v.boolean(),
            key4: v.exactOptional(v.boolean()),
            key5: v.number(),
            key6: v.nullish(v.number()),
          }),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'object',
        properties: {
          key1: { type: 'string' },
          key2: { type: 'string' },
          key3: { type: 'boolean' },
          key4: { type: 'boolean' },
          key5: { type: 'number' },
          key6: { anyOf: [{ type: 'number' }, { type: 'null' }] },
        },
        required: ['key1', 'key3', 'key5'],
      });
    });

    test('should convert strict object schema', () => {
      expect(
        convertSchema(
          {},
          v.strictObject({
            key1: v.string(),
            key2: v.optional(v.string()),
            key3: v.boolean(),
            key4: v.exactOptional(v.boolean()),
            key5: v.number(),
            key6: v.nullish(v.number()),
          }),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'object',
        properties: {
          key1: { type: 'string' },
          key2: { type: 'string' },
          key3: { type: 'boolean' },
          key4: { type: 'boolean' },
          key5: { type: 'number' },
          key6: { anyOf: [{ type: 'number' }, { type: 'null' }] },
        },
        required: ['key1', 'key3', 'key5'],
        additionalProperties: false,
      });
    });

    test('should convert object schema without required keys', () => {
      expect(
        convertSchema(
          {},
          v.object({
            key1: v.optional(v.string()),
            key2: v.exactOptional(v.boolean()),
            key3: v.nullish(v.number()),
          }),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'object',
        properties: {
          key1: { type: 'string' },
          key2: { type: 'boolean' },
          key3: { anyOf: [{ type: 'number' }, { type: 'null' }] },
        },
        required: [],
      });
    });

    test('should convert object schema for openapi-3.0', () => {
      expect(
        convertSchema(
          {},
          v.object({
            key1: v.string(),
            key2: v.optional(v.string()),
            key3: v.boolean(),
          }),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        type: 'object',
        properties: {
          key1: { type: 'string' },
          key2: { type: 'string' },
          key3: { type: 'boolean' },
        },
        required: ['key1', 'key3'],
      });
    });

    test.each([
      ['object', v.object({})],
      ['loose object', v.looseObject({})],
      ['strict object', v.strictObject({})],
      ['object with rest', v.objectWithRest({}, v.number())],
      [
        'object with only optional keys',
        v.object({
          key1: v.optional(v.string()),
          key2: v.exactOptional(v.boolean()),
          key3: v.nullish(v.number()),
        }),
      ],
    ])(
      'should omit empty required array of %s schema for openapi-3.0',
      (_, schema) => {
        const jsonSchema = convertSchema(
          {},
          schema,
          { target: 'openapi-3.0' },
          createContext()
        );
        expect(jsonSchema.type).toBe('object');
        expect(jsonSchema).not.toHaveProperty('required');
      }
    );

    test('should omit empty required array of nested object schema for openapi-3.0', () => {
      const jsonSchema = convertSchema(
        {},
        v.object({ child: v.object({}) }),
        { target: 'openapi-3.0' },
        createContext()
      );
      expect(jsonSchema.required).toStrictEqual(['child']);
      expect(jsonSchema.properties?.child).toStrictEqual({
        type: 'object',
        properties: {},
      });
      expect(jsonSchema.properties?.child).not.toHaveProperty('required');
    });

    test('should convert record schema', () => {
      expect(
        convertSchema(
          {},
          v.record(v.string(), v.number()),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'object',
        propertyNames: { type: 'string' },
        additionalProperties: { type: 'number' },
      });
    });

    test('should convert record schema with a picklist key', () => {
      expect(
        convertSchema(
          {},
          v.record(v.picklist(['foo', 'bar']), v.string()),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'object',
        propertyNames: { enum: ['foo', 'bar'], type: 'string' },
        additionalProperties: { type: 'string' },
      });
    });

    test('should convert record schema for openapi-3.0', () => {
      expect(
        convertSchema(
          {},
          v.record(v.string(), v.number()),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        type: 'object',
        additionalProperties: { type: 'number' },
      });
    });

    test('should convert record schema with pipe in key', () => {
      expect(
        convertSchema(
          {},
          v.record(v.pipe(v.string(), v.email()), v.number()),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'object',
        propertyNames: { type: 'string', format: 'email' },
        additionalProperties: { type: 'number' },
      });
    });

    test('should throw error for record with piped key schema for openapi-3.0', () => {
      const schema = v.record(v.pipe(v.string(), v.email()), v.number());
      const error =
        'The "record" schema with a schema for the key that contains a "pipe" cannot be converted to JSON Schema.';
      expect(() =>
        convertSchema({}, schema, { target: 'openapi-3.0' }, createContext())
      ).toThrowError(error);
      expect(() =>
        convertSchema(
          {},
          schema,
          { target: 'openapi-3.0', errorMode: 'throw' },
          createContext()
        )
      ).toThrowError(error);
    });

    test('should throw error for record schema with non-string schema key', () => {
      // @ts-expect-error
      const schema = v.record(v.number(), v.number());
      const error =
        'The "record" schema with the "number" schema for the key cannot be converted to JSON Schema.';
      expect(() =>
        convertSchema({}, schema, undefined, createContext())
      ).toThrowError(error);
      expect(() =>
        convertSchema({}, schema, { errorMode: 'throw' }, createContext())
      ).toThrowError(error);
    });

    test('should warn error for record schema with non-string schema key', () => {
      // @ts-expect-error
      const schema = v.record(v.pipe(v.number(), v.minValue(10)), v.number());
      expect(
        convertSchema({}, schema, { errorMode: 'warn' }, createContext())
      ).toStrictEqual({
        type: 'object',
        propertyNames: { type: 'number', minimum: 10 },
        additionalProperties: { type: 'number' },
      });
      expect(console.warn).toHaveBeenLastCalledWith(
        'The "record" schema with the "number" schema for the key cannot be converted to JSON Schema.'
      );
    });
  });

  describe('special schemas', () => {
    test('should convert any schema', () => {
      expect(
        convertSchema({}, v.any(), undefined, createContext())
      ).toStrictEqual({});
    });

    test('should convert unknown schema', () => {
      expect(
        convertSchema({}, v.unknown(), undefined, createContext())
      ).toStrictEqual({});
    });

    test('should convert nullable schema without default', () => {
      expect(
        convertSchema({}, v.nullable(v.string()), undefined, createContext())
      ).toStrictEqual({
        anyOf: [{ type: 'string' }, { type: 'null' }],
      });
    });

    test('should convert nullable schema for openapi-3.0', () => {
      expect(
        convertSchema(
          {},
          v.nullable(v.string()),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        type: 'string',
        nullable: true,
      });
    });

    test('should convert nullable schema with default for openapi-3.0', () => {
      expect(
        convertSchema(
          {},
          v.nullable(v.string(), 'foo'),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        type: 'string',
        nullable: true,
        default: 'foo',
      });
    });

    test('should convert nullable schema with default', () => {
      expect(
        convertSchema(
          {},
          v.nullable(v.string(), 'foo'),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        anyOf: [{ type: 'string' }, { type: 'null' }],
        default: 'foo',
      });
      expect(
        convertSchema(
          {},
          v.nullable(v.string(), () => 'foo'),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        anyOf: [{ type: 'string' }, { type: 'null' }],
        default: 'foo',
      });
    });

    test('should convert nullish schema without default', () => {
      expect(
        convertSchema({}, v.nullish(v.string()), undefined, createContext())
      ).toStrictEqual({
        anyOf: [{ type: 'string' }, { type: 'null' }],
      });
    });

    test('should convert nullish schema for openapi-3.0', () => {
      expect(
        convertSchema(
          {},
          v.nullish(v.number()),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        type: 'number',
        nullable: true,
      });
    });

    test('should convert nullish schema with default for openapi-3.0', () => {
      expect(
        convertSchema(
          {},
          v.nullish(v.number(), 42),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        type: 'number',
        nullable: true,
        default: 42,
      });
    });

    test('should convert nullish schema with default', () => {
      expect(
        convertSchema(
          {},
          v.nullish(v.string(), 'foo'),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        anyOf: [{ type: 'string' }, { type: 'null' }],
        default: 'foo',
      });
      expect(
        convertSchema(
          {},
          v.nullable(v.string(), () => 'foo'),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        anyOf: [{ type: 'string' }, { type: 'null' }],
        default: 'foo',
      });
    });

    test('should convert never schema', () => {
      expect(
        convertSchema({}, v.never(), undefined, createContext())
      ).toStrictEqual({
        not: {},
      });
    });

    test('should convert exact optional schema without default', () => {
      expect(
        convertSchema(
          {},
          v.exactOptional(v.string()),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'string',
      });
    });

    test('should convert exact optional schema with default', () => {
      expect(
        convertSchema(
          {},
          v.exactOptional(v.string(), 'foo'),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'string',
        default: 'foo',
      });
      expect(
        convertSchema(
          {},
          v.exactOptional(v.string(), () => 'foo'),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'string',
        default: 'foo',
      });
    });

    test('should convert optional schema without default', () => {
      expect(
        convertSchema({}, v.optional(v.string()), undefined, createContext())
      ).toStrictEqual({
        type: 'string',
      });
    });

    test('should convert optional schema with default', () => {
      expect(
        convertSchema(
          {},
          v.optional(v.string(), 'foo'),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'string',
        default: 'foo',
      });
      expect(
        convertSchema(
          {},
          v.optional(v.string(), () => 'foo'),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'string',
        default: 'foo',
      });
    });

    test('should convert undefinedable schema without default', () => {
      expect(
        convertSchema(
          {},
          v.undefinedable(v.string()),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'string',
      });
    });

    test('should convert undefinedable schema with default', () => {
      expect(
        convertSchema(
          {},
          v.undefinedable(v.string(), 'foo'),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'string',
        default: 'foo',
      });
      expect(
        convertSchema(
          {},
          v.undefinedable(v.string(), () => 'foo'),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'string',
        default: 'foo',
      });
    });

    test('should convert supported literal schema', () => {
      expect(
        convertSchema({}, v.literal(true), undefined, createContext())
      ).toStrictEqual({
        const: true,
      });
      expect(
        convertSchema({}, v.literal(123), undefined, createContext())
      ).toStrictEqual({
        const: 123,
      });
      expect(
        convertSchema({}, v.literal('foo'), undefined, createContext())
      ).toStrictEqual({
        const: 'foo',
      });
    });

    test('should convert literal schema for openapi-3.0', () => {
      expect(
        convertSchema(
          {},
          v.literal('test'),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        enum: ['test'],
      });
      expect(
        convertSchema(
          {},
          v.literal(42),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        enum: [42],
      });
      expect(
        convertSchema(
          {},
          v.literal(true),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        enum: [true],
      });
    });

    test('should throw error for unsupported literal schema', () => {
      const schema1 = v.literal(123n);
      const schema2 = v.literal(Symbol('foo'));
      const error = 'The value of the "literal" schema is not JSON compatible.';
      expect(() =>
        convertSchema({}, schema1, undefined, createContext())
      ).toThrowError(error);
      expect(() =>
        convertSchema({}, schema1, { errorMode: 'throw' }, createContext())
      ).toThrowError(error);
      expect(() =>
        convertSchema({}, schema2, undefined, createContext())
      ).toThrowError(error);
      expect(() =>
        convertSchema({}, schema2, { errorMode: 'throw' }, createContext())
      ).toThrowError(error);
    });

    test.each(['draft-07', 'draft-2020-12', 'openapi-3.0'] as const)(
      'should reject non-finite numeric literals for %s',
      (target) => {
        for (const literal of [NaN, Infinity, -Infinity]) {
          expect(() =>
            convertSchema({}, v.literal(literal), { target }, createContext())
          ).toThrowError(
            'The value of the "literal" schema is not JSON compatible.'
          );
        }
      }
    );

    test('should warn error for unsupported literal schema', () => {
      expect(
        convertSchema(
          {},
          v.literal(123n),
          { errorMode: 'warn' },
          createContext()
        )
      ).toStrictEqual({});
      expect(console.warn).toHaveBeenLastCalledWith(
        'The value of the "literal" schema is not JSON compatible.'
      );
      const symbol = Symbol('foo');
      expect(
        convertSchema(
          {},
          v.literal(symbol),
          { errorMode: 'warn' },
          createContext()
        )
      ).toStrictEqual({});
      expect(console.warn).toHaveBeenLastCalledWith(
        'The value of the "literal" schema is not JSON compatible.'
      );
    });

    test.each(['warn', 'ignore'] as const)(
      'should skip unsupported literal values in %s mode',
      (errorMode) => {
        for (const target of [
          'draft-07',
          'draft-2020-12',
          'openapi-3.0',
        ] as const) {
          for (const value of [NaN, Infinity, -Infinity, 123n, Symbol('foo')]) {
            expect(
              convertSchema(
                { title: 'foo' },
                v.literal(value),
                { target, errorMode },
                createContext()
              )
            ).toStrictEqual({ title: 'foo' });
            if (errorMode === 'warn') {
              expect(console.warn).toHaveBeenLastCalledWith(
                'The value of the "literal" schema is not JSON compatible.'
              );
            }
          }
        }
      }
    );

    test('should convert enum schema', () => {
      enum TestEnum {
        KEY1,
        KEY2,
        KEY3 = 'foo',
        KEY4 = 123,
      }
      expect(
        convertSchema(
          {},
          // @ts-expect-error
          v.enum(TestEnum),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: ['string', 'number'],
        enum: [0, 1, 'foo', 123],
      });

      enum TestOnlyNumbersEnum {
        KEY1,
        KEY2,
      }
      expect(
        convertSchema(
          {},
          // @ts-expect-error
          v.enum(TestOnlyNumbersEnum),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'number',
        enum: [0, 1],
      });

      enum TestOnlyStringsEnum {
        KEY1 = 'key1',
        KEY2 = 'key2',
      }
      expect(
        convertSchema(
          {},
          // @ts-expect-error
          v.enum(TestOnlyStringsEnum),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'string',
        enum: ['key1', 'key2'],
      });
    });

    test('should preserve finite numeric enum and picklist options', () => {
      for (const schema of [
        v.enum<v.Enum>({ ZERO: 0, NEGATIVE: -1.5, LARGE: Number.MAX_VALUE }),
        v.picklist([0, -1.5, Number.MAX_VALUE]),
      ]) {
        expect(
          convertSchema({}, schema, undefined, createContext())
        ).toStrictEqual({
          type: 'number',
          enum: [0, -1.5, Number.MAX_VALUE],
        });
      }
    });

    test('should convert enum schema for openapi-3.0', () => {
      enum TestEnum {
        KEY1,
        KEY2,
        KEY3 = 'foo',
        KEY4 = 123,
      }
      expect(
        convertSchema(
          {},
          // @ts-expect-error
          v.enum(TestEnum),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        enum: [0, 1, 'foo', 123],
      });

      enum TestOnlyNumbersEnum {
        KEY1,
        KEY2,
      }
      expect(
        convertSchema(
          {},
          // @ts-expect-error
          v.enum(TestOnlyNumbersEnum),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        type: 'number',
        enum: [0, 1],
      });

      enum TestOnlyStringsEnum {
        KEY1 = 'key1',
        KEY2 = 'key2',
      }
      expect(
        convertSchema(
          {},
          // @ts-expect-error
          v.enum(TestOnlyStringsEnum),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        type: 'string',
        enum: ['key1', 'key2'],
      });
    });

    test.each(['draft-07', 'draft-2020-12', 'openapi-3.0'] as const)(
      'should throw error for non-finite enum option for %s',
      (target) => {
        for (const option of [NaN, Infinity, -Infinity]) {
          const schema = v.enum<v.Enum>({ KEY1: 1, KEY2: option });
          const error =
            'An option of the "enum" schema is not JSON compatible.';
          expect(() =>
            convertSchema({}, schema, { target }, createContext())
          ).toThrowError(error);
          expect(() =>
            convertSchema(
              {},
              schema,
              { target, errorMode: 'throw' },
              createContext()
            )
          ).toThrowError(error);
        }
      }
    );

    test.each(['warn', 'ignore'] as const)(
      'should skip non-finite enum options in %s mode',
      (errorMode) => {
        for (const target of [
          'draft-07',
          'draft-2020-12',
          'openapi-3.0',
        ] as const) {
          for (const option of [NaN, Infinity, -Infinity]) {
            expect(
              convertSchema(
                { title: 'foo' },
                v.enum<v.Enum>({ KEY1: 1, KEY2: option }),
                { target, errorMode },
                createContext()
              )
            ).toStrictEqual({ title: 'foo' });
            if (errorMode === 'warn') {
              expect(console.warn).toHaveBeenLastCalledWith(
                'An option of the "enum" schema is not JSON compatible.'
              );
            }
          }
        }
      }
    );

    test('should convert empty enum and picklist schemas', () => {
      enum EmptyEnum {}
      for (const schema of [v.enum<v.Enum>(EmptyEnum), v.picklist([])]) {
        expect(
          convertSchema({}, schema, undefined, createContext())
        ).toStrictEqual({
          type: 'string',
          not: {},
        });
      }
    });

    test('should convert supported picklist schema', () => {
      expect(
        convertSchema(
          {},
          v.picklist(['foo', 123, 'bar', 456]),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: ['string', 'number'],
        enum: ['foo', 123, 'bar', 456],
      });

      expect(
        convertSchema(
          {},
          v.picklist(['foo', 'bar']),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        type: 'string',
        enum: ['foo', 'bar'],
      });

      expect(
        convertSchema({}, v.picklist([123, 456]), undefined, createContext())
      ).toStrictEqual({
        type: 'number',
        enum: [123, 456],
      });
    });

    test('should convert supported picklist schema for openapi-3.0', () => {
      expect(
        convertSchema(
          {},
          v.picklist(['foo', 123, 'bar', 456]),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        enum: ['foo', 123, 'bar', 456],
      });

      expect(
        convertSchema(
          {},
          v.picklist(['foo', 'bar']),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        type: 'string',
        enum: ['foo', 'bar'],
      });

      expect(
        convertSchema(
          {},
          v.picklist([123, 456]),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        type: 'number',
        enum: [123, 456],
      });
    });

    test('should throw error for unsupported picklist schema', () => {
      const schema = v.picklist([123n, 456n]);
      const error =
        'An option of the "picklist" schema is not JSON compatible.';
      expect(() =>
        convertSchema({}, schema, undefined, createContext())
      ).toThrowError(error);
      expect(() =>
        convertSchema({}, schema, { errorMode: 'throw' }, createContext())
      ).toThrowError(error);
    });

    test('should warn error for unsupported picklist schema', () => {
      expect(
        convertSchema(
          {},
          v.picklist([123n, 456n]),
          { errorMode: 'warn' },
          createContext()
        )
      ).toStrictEqual({});
      expect(console.warn).toHaveBeenLastCalledWith(
        'An option of the "picklist" schema is not JSON compatible.'
      );
    });

    test('should reject a boolean picklist option', () => {
      expect(() =>
        convertSchema(
          {},
          // @ts-expect-error
          v.picklist([true, 'a']),
          undefined,
          createContext()
        )
      ).toThrowError(
        'An option of the "picklist" schema is not JSON compatible.'
      );
    });

    test.each(['draft-07', 'draft-2020-12', 'openapi-3.0'] as const)(
      'should throw error for non-finite picklist option for %s',
      (target) => {
        for (const option of [NaN, Infinity, -Infinity]) {
          const schema = v.picklist([1, option]);
          const error =
            'An option of the "picklist" schema is not JSON compatible.';
          expect(() =>
            convertSchema({}, schema, { target }, createContext())
          ).toThrowError(error);
          expect(() =>
            convertSchema(
              {},
              schema,
              { target, errorMode: 'throw' },
              createContext()
            )
          ).toThrowError(error);
        }
      }
    );

    test.each(['warn', 'ignore'] as const)(
      'should skip unsupported picklist options in %s mode',
      (errorMode) => {
        for (const target of [
          'draft-07',
          'draft-2020-12',
          'openapi-3.0',
        ] as const) {
          for (const option of [NaN, Infinity, -Infinity, 123n]) {
            expect(
              convertSchema(
                { title: 'foo' },
                v.picklist([1, option]),
                { target, errorMode },
                createContext()
              )
            ).toStrictEqual({ title: 'foo' });
            if (errorMode === 'warn') {
              expect(console.warn).toHaveBeenLastCalledWith(
                'An option of the "picklist" schema is not JSON compatible.'
              );
            }
          }
        }
      }
    );

    test('should convert union schema', () => {
      expect(
        convertSchema(
          {},
          v.union([v.string(), v.boolean()]),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        anyOf: [{ type: 'string' }, { type: 'boolean' }],
      });
    });

    test('should convert empty union, variant, and intersect schemas', () => {
      expect(
        convertSchema({}, v.union([]), undefined, createContext())
      ).toStrictEqual({
        not: {},
      });
      expect(
        convertSchema({}, v.variant('type', []), undefined, createContext())
      ).toStrictEqual({
        not: {},
      });
      expect(
        convertSchema({}, v.intersect([]), undefined, createContext())
      ).toStrictEqual({
        not: {},
      });
    });

    test('should convert variant schema', () => {
      const fooSchema = v.object({ type: v.literal('foo'), foo: v.string() });
      const barSchema = v.object({ type: v.literal('bar'), bar: v.number() });
      const bazSchema = v.object({ type: v.literal('baz'), baz: v.boolean() });
      const innerVariant = v.variant('type', [fooSchema, barSchema]);
      const fooJsonSchema = {
        type: 'object',
        properties: {
          type: { const: 'foo' },
          foo: { type: 'string' },
        },
        required: ['type', 'foo'],
      };
      const barJsonSchema = {
        type: 'object',
        properties: {
          type: { const: 'bar' },
          bar: { type: 'number' },
        },
        required: ['type', 'bar'],
      };
      const bazJsonSchema = {
        type: 'object',
        properties: {
          type: { const: 'baz' },
          baz: { type: 'boolean' },
        },
        required: ['type', 'baz'],
      };
      expect(
        convertSchema({}, innerVariant, undefined, createContext())
      ).toStrictEqual({
        oneOf: [fooJsonSchema, barJsonSchema],
      });
      expect(
        convertSchema(
          {},
          v.variant('type', [innerVariant, bazSchema]),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        oneOf: [fooJsonSchema, barJsonSchema, bazJsonSchema],
      });
      expect(
        convertSchema(
          {},
          v.variant('type', [
            v.pipe(innerVariant, v.description('inner')),
            bazSchema,
          ]),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        oneOf: [
          {
            oneOf: [fooJsonSchema, barJsonSchema],
            description: 'inner',
          },
          bazJsonSchema,
        ],
      });
      expect(
        convertSchema(
          {},
          v.variant('type', [innerVariant, bazSchema]),
          undefined,
          createContext({
            definitions: {},
            referenceMap: new ReferenceMap().set(innerVariant, 'innerVariant'),
          })
        )
      ).toStrictEqual({
        oneOf: [{ $ref: '#/$defs/innerVariant' }, bazJsonSchema],
      });
      // A non-variant option whose `overrideSchema` returns a bare `oneOf`
      // stays a single branch instead of being spliced into the outer array
      const quxSchema = v.object({ type: v.literal('qux'), qux: v.string() });
      expect(
        convertSchema(
          {},
          v.variant('type', [quxSchema, bazSchema]),
          {
            overrideSchema({ valibotSchema }) {
              if (valibotSchema === quxSchema) {
                return { oneOf: [{ type: 'string' }, { type: 'number' }] };
              }
            },
          },
          createContext()
        )
      ).toStrictEqual({
        oneOf: [
          { oneOf: [{ type: 'string' }, { type: 'number' }] },
          bazJsonSchema,
        ],
      });
      // Overlapping discriminator values keep the nested `oneOf` intact so
      // inputs accepted by the outer `variant` are not rejected
      const branch = (field: string) =>
        v.object({ kind: v.literal('x'), [field]: v.string() });
      const overlappingInner = v.variant('kind', [branch('a'), branch('b')]);
      expect(
        convertSchema(
          {},
          v.variant('kind', [overlappingInner, branch('c')]),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        oneOf: [
          {
            oneOf: [
              {
                type: 'object',
                properties: {
                  kind: { const: 'x' },
                  a: { type: 'string' },
                },
                required: ['kind', 'a'],
              },
              {
                type: 'object',
                properties: {
                  kind: { const: 'x' },
                  b: { type: 'string' },
                },
                required: ['kind', 'b'],
              },
            ],
          },
          {
            type: 'object',
            properties: {
              kind: { const: 'x' },
              c: { type: 'string' },
            },
            required: ['kind', 'c'],
          },
        ],
      });
      // Overlapping picklist/literal discriminators stay nested, while
      // disjoint picklist/literal discriminators flatten
      expect(
        convertSchema(
          {},
          v.variant('type', [
            v.variant('type', [
              v.object({ type: v.picklist(['a', 'b']), a: v.string() }),
              v.object({ type: v.literal('b'), b: v.number() }),
            ]),
            v.object({ type: v.literal('c'), c: v.boolean() }),
          ]),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        oneOf: [
          {
            oneOf: [
              {
                type: 'object',
                properties: {
                  type: { enum: ['a', 'b'], type: 'string' },
                  a: { type: 'string' },
                },
                required: ['type', 'a'],
              },
              {
                type: 'object',
                properties: {
                  type: { const: 'b' },
                  b: { type: 'number' },
                },
                required: ['type', 'b'],
              },
            ],
          },
          {
            type: 'object',
            properties: {
              type: { const: 'c' },
              c: { type: 'boolean' },
            },
            required: ['type', 'c'],
          },
        ],
      });
      expect(
        convertSchema(
          {},
          v.variant('type', [
            v.variant('type', [
              v.object({ type: v.picklist(['a', 'b']), a: v.string() }),
              v.object({ type: v.literal('d'), d: v.number() }),
            ]),
            v.object({ type: v.literal('c'), c: v.boolean() }),
          ]),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        oneOf: [
          {
            type: 'object',
            properties: {
              type: { enum: ['a', 'b'], type: 'string' },
              a: { type: 'string' },
            },
            required: ['type', 'a'],
          },
          {
            type: 'object',
            properties: {
              type: { const: 'd' },
              d: { type: 'number' },
            },
            required: ['type', 'd'],
          },
          {
            type: 'object',
            properties: {
              type: { const: 'c' },
              c: { type: 'boolean' },
            },
            required: ['type', 'c'],
          },
        ],
      });
      // Optional discriminator stays nested since `{}` matches both branches
      expect(
        convertSchema(
          {},
          v.variant('type', [
            v.variant('type', [
              v.object({ type: v.optional(v.literal('foo')) }),
              v.object({ type: v.optional(v.literal('bar')) }),
            ]),
            bazSchema,
          ]),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        oneOf: [
          {
            oneOf: [
              {
                type: 'object',
                properties: { type: { const: 'foo' } },
                required: [],
              },
              {
                type: 'object',
                properties: { type: { const: 'bar' } },
                required: [],
              },
            ],
          },
          bazJsonSchema,
        ],
      });
      // Multi-key and 3-level nested variants with disjoint discriminators flatten
      const deepLeaf1 = v.object({
        type: v.literal('a'),
        sub: v.literal('1'),
        leaf: v.literal('x'),
      });
      const deepLeaf2 = v.object({
        type: v.literal('a'),
        sub: v.literal('1'),
        leaf: v.literal('y'),
      });
      const subTwo = v.object({
        type: v.literal('a'),
        sub: v.literal('2'),
      });
      expect(
        convertSchema(
          {},
          v.variant('type', [
            v.variant('sub', [
              v.variant('leaf', [deepLeaf1, deepLeaf2]),
              subTwo,
            ]),
            bazSchema,
          ]),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        oneOf: [
          {
            type: 'object',
            properties: {
              type: { const: 'a' },
              sub: { const: '1' },
              leaf: { const: 'x' },
            },
            required: ['type', 'sub', 'leaf'],
          },
          {
            type: 'object',
            properties: {
              type: { const: 'a' },
              sub: { const: '1' },
              leaf: { const: 'y' },
            },
            required: ['type', 'sub', 'leaf'],
          },
          {
            type: 'object',
            properties: {
              type: { const: 'a' },
              sub: { const: '2' },
            },
            required: ['type', 'sub'],
          },
          bazJsonSchema,
        ],
      });
      // OpenAPI 3.0 emits enum instead of const; disjoint literals flatten while
      // overlapping literals stay nested
      expect(
        convertSchema(
          {},
          v.variant('type', [innerVariant, bazSchema]),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        oneOf: [
          {
            type: 'object',
            properties: {
              type: { enum: ['foo'] },
              foo: { type: 'string' },
            },
            required: ['type', 'foo'],
          },
          {
            type: 'object',
            properties: {
              type: { enum: ['bar'] },
              bar: { type: 'number' },
            },
            required: ['type', 'bar'],
          },
          {
            type: 'object',
            properties: {
              type: { enum: ['baz'] },
              baz: { type: 'boolean' },
            },
            required: ['type', 'baz'],
          },
        ],
      });
      expect(
        convertSchema(
          {},
          v.variant('kind', [overlappingInner, branch('c')]),
          { target: 'openapi-3.0' },
          createContext()
        )
      ).toStrictEqual({
        oneOf: [
          {
            oneOf: [
              {
                type: 'object',
                properties: {
                  kind: { enum: ['x'] },
                  a: { type: 'string' },
                },
                required: ['kind', 'a'],
              },
              {
                type: 'object',
                properties: {
                  kind: { enum: ['x'] },
                  b: { type: 'string' },
                },
                required: ['kind', 'b'],
              },
            ],
          },
          {
            type: 'object',
            properties: {
              kind: { enum: ['x'] },
              c: { type: 'string' },
            },
            required: ['kind', 'c'],
          },
        ],
      });
      // An inner variant replaced by `overrideSchema` with non-disjoint
      // branches stays nested instead of being flattened into the outer `oneOf`
      expect(
        convertSchema(
          {},
          v.variant('type', [innerVariant, bazSchema]),
          {
            overrideSchema({ valibotSchema }) {
              if (valibotSchema === innerVariant) {
                return {
                  oneOf: [
                    { type: 'object' },
                    { properties: { type: { const: 'baz' } } },
                  ],
                };
              }
            },
          },
          createContext()
        )
      ).toStrictEqual({
        oneOf: [
          {
            oneOf: [
              { type: 'object' },
              { properties: { type: { const: 'baz' } } },
            ],
          },
          bazJsonSchema,
        ],
      });
    });

    test('should convert intersect schema', () => {
      expect(
        convertSchema(
          {},
          v.intersect([
            v.object({ foo: v.string() }),
            v.object({ bar: v.number() }),
          ]),
          undefined,
          createContext()
        )
      ).toStrictEqual({
        allOf: [
          {
            type: 'object',
            properties: {
              foo: { type: 'string' },
            },
            required: ['foo'],
          },
          {
            type: 'object',
            properties: {
              bar: { type: 'number' },
            },
            required: ['bar'],
          },
        ],
      });
    });

    test('should convert simple lazy schema without definitions', () => {
      const stringSchema = v.string();
      const lazyGetter = () => stringSchema;
      const context = createContext();
      expect(
        convertSchema({}, v.lazy(lazyGetter), undefined, context)
      ).toStrictEqual({ $ref: '#/$defs/0' });
      expect(context).toStrictEqual({
        definitions: { '0': { type: 'string' } },
        referenceMap: new ReferenceMap().set(stringSchema, '0'),
        getterMap: new Map().set(lazyGetter, stringSchema),
      });
    });

    test('should convert simple lazy schema with definitions', () => {
      const stringSchema = v.string();
      const lazyGetter = () => stringSchema;
      const context = createContext({
        definitions: { testSchema: { type: 'string' } },
        referenceMap: new ReferenceMap().set(stringSchema, 'stringSchema'),
      });
      expect(
        convertSchema(
          {},
          v.lazy(lazyGetter),
          { definitions: { stringSchema } },
          context
        )
      ).toStrictEqual({ $ref: '#/$defs/stringSchema' });
      expect(context).toStrictEqual({
        definitions: { testSchema: { type: 'string' } },
        referenceMap: new ReferenceMap().set(stringSchema, 'stringSchema'),
        getterMap: new Map().set(lazyGetter, stringSchema),
      });
    });

    test('should not reuse taken key for generated reference ID', () => {
      const numberSchema = v.number();
      const stringSchema = v.string();
      const lazyGetter = () => stringSchema;
      const createTakenContext = () =>
        createContext({
          definitions: { '0': { type: 'number' } },
          referenceMap: new ReferenceMap().set(numberSchema, '0'),
        });

      const firstContext = createTakenContext();
      expect(
        convertSchema({}, v.lazy(lazyGetter), undefined, firstContext)
      ).toStrictEqual({ $ref: '#/$defs/1' });
      expect(firstContext).toStrictEqual({
        definitions: { '0': { type: 'number' }, '1': { type: 'string' } },
        referenceMap: new ReferenceMap()
          .set(numberSchema, '0')
          .set(stringSchema, '1'),
        getterMap: new Map().set(lazyGetter, stringSchema),
      });

      // Hint: The second conversion must return the same reference ID as the
      // first one, as the ID only depends on the conversion context.
      const secondContext = createTakenContext();
      expect(
        convertSchema({}, v.lazy(lazyGetter), undefined, secondContext)
      ).toStrictEqual({ $ref: '#/$defs/1' });
    });

    test('should skip taken keys for every generated reference ID', () => {
      const takenSchema = v.number();
      const wrappedSchemas = [v.string(), v.boolean(), v.null()];
      const context = createContext({
        definitions: { '1': { type: 'number' } },
        referenceMap: new ReferenceMap().set(takenSchema, '1'),
      });

      // Hint: Reference IDs are allocated one after the other within a single
      // context, so every allocation must skip the taken `'1'` key, not just
      // the first one.
      for (const [index, wrappedSchema] of wrappedSchemas.entries()) {
        expect(
          convertSchema(
            {},
            v.lazy(() => wrappedSchema),
            undefined,
            context
          )
        ).toStrictEqual({ $ref: `#/$defs/${['0', '2', '3'][index]}` });
      }

      expect(context.definitions).toStrictEqual({
        '0': { type: 'string' },
        '1': { type: 'number' },
        '2': { type: 'boolean' },
        '3': { type: 'null' },
      });
      expect([...context.referenceMap.values()]).toStrictEqual([
        '1',
        '0',
        '2',
        '3',
      ]);
    });

    test('should convert recursive lazy schema with static getter', () => {
      // Returns a static reference that never changes
      const lazyGetter = () => nodeSchema;
      const nodeSchema: v.GenericSchema = v.object({
        node: v.optional(v.lazy(lazyGetter)),
      });
      const context = createContext();
      expect(
        convertSchema(
          {},
          // @ts-expect-error
          nodeSchema,
          undefined,
          context
        )
      ).toStrictEqual({
        type: 'object',
        properties: { node: { $ref: '#/$defs/0' } },
        required: [],
      });
      expect(context).toStrictEqual({
        definitions: {
          '0': {
            type: 'object',
            properties: { node: { $ref: '#/$defs/0' } },
            required: [],
          },
        },
        referenceMap: new ReferenceMap().set(nodeSchema, '0'),
        getterMap: new Map().set(lazyGetter, nodeSchema),
      });
    });

    test('should convert recursive lazy schema with dynamic getter', () => {
      // Returns a dynamic reference that always changes
      const lazyGetter = () => v.nullable(nodeSchema);
      const nodeSchema: v.GenericSchema = v.object({
        node: v.lazy(lazyGetter),
      });
      const context = createContext();
      expect(
        convertSchema(
          {},
          // @ts-expect-error
          nodeSchema,
          undefined,
          context
        )
      ).toStrictEqual({
        type: 'object',
        properties: { node: { $ref: '#/$defs/0' } },
        required: ['node'],
      });
      expect(context).toStrictEqual({
        definitions: {
          '0': {
            anyOf: [
              {
                type: 'object',
                properties: { node: { $ref: '#/$defs/0' } },
                required: ['node'],
              },
              { type: 'null' },
            ],
          },
        },
        referenceMap: new ReferenceMap().set(expect.any(Object), '0'),
        getterMap: new Map().set(lazyGetter, expect.any(Object)),
      });
    });

    test('should convert simple lazy schema without custom reference ID', () => {
      const wrappedSchema = v.string();
      expect(
        convertSchema(
          {},
          v.lazy(() => wrappedSchema),
          {
            overrideRef({ valibotSchema }) {
              if (valibotSchema === wrappedSchema) {
                return '#/$custom/reference';
              }
            },
          },
          createContext()
        )
      ).toStrictEqual({ $ref: '#/$custom/reference' });
    });

    test('should convert recursive schema', () => {
      const definition = vi.fn((self: v.Ref) =>
        v.object({
          name: v.string(),
          subcategories: v.array(self),
        })
      );
      const schema = v.recursive(definition);
      const context = createContext();
      const jsonSchema = convertSchema({}, schema, undefined, context);
      expect(definition).toHaveBeenCalledTimes(1);
      expect(schema.wrapped).toBe(definition.mock.results[0].value);
      const referenceId = context.referenceMap.get(schema);

      expect(jsonSchema).toStrictEqual({
        $ref: `#/$defs/${referenceId}`,
      });
      expect(context.definitions).toStrictEqual({
        [referenceId!]: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            subcategories: {
              type: 'array',
              items: { $ref: `#/$defs/${referenceId}` },
            },
          },
          required: ['name', 'subcategories'],
        },
      });
    });

    test('should convert recursive schema without colliding with existing definitions', () => {
      const schema = v.recursive((self) =>
        v.object({
          name: v.string(),
          subcategories: v.array(self),
        })
      );
      const definitions = Object.fromEntries(
        Array.from({ length: 100 }, (_, index) => [
          `${index}`,
          { type: 'string' as const },
        ])
      );
      const expectedDefinitions = { ...definitions };
      const existingReferenceIds = new Set([
        '100',
        ...Object.keys(definitions),
      ]);
      const context = createContext({
        definitions,
        referenceMap: new ReferenceMap().set(v.string(), '100'),
      });

      const jsonSchema = convertSchema({}, schema, undefined, context);
      const referenceId = context.referenceMap.get(schema);

      expect(referenceId).toBeDefined();
      expect(existingReferenceIds.has(referenceId!)).toBe(false);
      expect(context.definitions).toMatchObject(expectedDefinitions);
      expect(context.definitions['100']).toBeUndefined();
      expect(jsonSchema).toStrictEqual({
        $ref: `#/$defs/${referenceId}`,
      });
      expect(context.definitions[referenceId!]).toStrictEqual({
        type: 'object',
        properties: {
          name: { type: 'string' },
          subcategories: {
            type: 'array',
            items: { $ref: `#/$defs/${referenceId}` },
          },
        },
        required: ['name', 'subcategories'],
      });
    });

    test('should convert recursive schema as definition', () => {
      const schema = v.recursive((self) =>
        v.object({
          name: v.string(),
          subcategories: v.array(self),
        })
      );
      const context = createContext({
        definitions: {},
        referenceMap: new ReferenceMap().set(schema, 'Category'),
      });

      expect(convertSchema({}, schema, undefined, context, true)).toStrictEqual(
        {
          type: 'object',
          properties: {
            name: { type: 'string' },
            subcategories: {
              type: 'array',
              items: { $ref: '#/$defs/Category' },
            },
          },
          required: ['name', 'subcategories'],
        }
      );
      expect(context.definitions).toStrictEqual({
        Category: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            subcategories: {
              type: 'array',
              items: { $ref: '#/$defs/Category' },
            },
          },
          required: ['name', 'subcategories'],
        },
      });
    });

    test('should convert recursive schema with inherited definition key', () => {
      const schema = v.recursive((self) =>
        v.object({
          name: v.string(),
          subcategories: v.array(self),
        })
      );
      const context = createContext({
        definitions: {},
        referenceMap: new ReferenceMap().set(schema, 'toString'),
      });

      expect(convertSchema({}, schema, undefined, context, true)).toStrictEqual(
        {
          type: 'object',
          properties: {
            name: { type: 'string' },
            subcategories: {
              type: 'array',
              items: { $ref: '#/$defs/toString' },
            },
          },
          required: ['name', 'subcategories'],
        }
      );
      expect(
        Object.prototype.hasOwnProperty.call(context.definitions, 'toString')
      ).toBe(true);
      expect(context.definitions.toString).toStrictEqual({
        type: 'object',
        properties: {
          name: { type: 'string' },
          subcategories: {
            type: 'array',
            items: { $ref: '#/$defs/toString' },
          },
        },
        required: ['name', 'subcategories'],
      });
    });

    test('should convert recursive schema without custom reference ID', () => {
      const schema = v.recursive((self) =>
        v.object({
          name: v.string(),
          subcategories: v.array(self),
        })
      );
      const schemaReference: unknown = schema;
      expect(
        convertSchema(
          {},
          schema,
          {
            overrideRef({ valibotSchema }) {
              if (valibotSchema === schemaReference) {
                return '#/$custom/reference';
              }
            },
          },
          createContext()
        )
      ).toStrictEqual({ $ref: '#/$custom/reference' });
    });
  });

  describe('mutual recursive schemas', () => {
    test('should convert a cycle between named definitions', () => {
      const schemas = v.mutualRecursive((ref) => ({
        parent: v.object({ children: v.array(ref('child')) }),
        child: v.object({ parent: ref('parent') }),
      }));
      const context = createContext();
      const jsonSchema = convertSchema({}, schemas.parent, undefined, context);
      const parentId = context.referenceMap.get(schemas.parent);
      const childId = context.referenceMap.get(schemas.child.wrapped);

      expect(parentId).toBeDefined();
      expect(childId).toBeDefined();
      expect(childId).not.toBe(parentId);
      expect(jsonSchema).toStrictEqual({ $ref: `#/$defs/${parentId}` });
      expect(context.definitions).toStrictEqual({
        [parentId!]: {
          type: 'object',
          properties: {
            children: {
              type: 'array',
              items: { $ref: `#/$defs/${childId}` },
            },
          },
          required: ['children'],
        },
        [childId!]: {
          type: 'object',
          properties: { parent: { $ref: `#/$defs/${parentId}` } },
          required: ['parent'],
        },
      });
      expect(
        convertSchema({}, schemas.child, undefined, context)
      ).toStrictEqual({ $ref: `#/$defs/${childId}` });
    });
  });

  describe('other schemas', () => {
    test('should throw error for unsupported file schema', () => {
      const schema = v.file();
      const error = 'The "file" schema cannot be converted to JSON Schema.';
      expect(() =>
        convertSchema(
          {},
          // @ts-expect-error
          schema,
          undefined,
          createContext()
        )
      ).toThrowError(error);
      expect(() =>
        convertSchema(
          {},
          // @ts-expect-error
          schema,
          { errorMode: 'throw' },
          createContext()
        )
      ).toThrowError(error);
    });

    test('should warn error for unsupported file schema', () => {
      expect(
        // @ts-expect-error
        convertSchema({}, v.file(), { errorMode: 'warn' }, createContext())
      ).toStrictEqual({});
      expect(console.warn).toHaveBeenLastCalledWith(
        'The "file" schema cannot be converted to JSON Schema.'
      );
    });
  });

  describe('custom config', () => {
    test('should allow overriding schemas with unsupported values', () => {
      for (const [schema, error] of [
        [
          v.literal(Infinity),
          'The value of the "literal" schema is not JSON compatible.',
        ],
        [
          v.enum<v.Enum>({ KEY1: Infinity }),
          'An option of the "enum" schema is not JSON compatible.',
        ],
        [
          v.picklist([Infinity]),
          'An option of the "picklist" schema is not JSON compatible.',
        ],
      ] as const) {
        expect(
          convertSchema(
            { title: 'foo' },
            schema,
            {
              overrideSchema({ jsonSchema, errors }) {
                expect(jsonSchema).toStrictEqual({ title: 'foo' });
                expect(errors).toStrictEqual([error]);
                return { type: 'string' };
              },
            },
            createContext()
          )
        ).toStrictEqual({ type: 'string' });
      }
    });

    test('should override JSON Schema and suppress error', () => {
      expect(() =>
        convertSchema(
          {},
          // @ts-expect-error
          v.date(),
          { overrideSchema: () => null },
          createContext()
        )
      ).toThrowError('The "date" schema cannot be converted to JSON Schema.');
      expect(
        convertSchema(
          {},
          // @ts-expect-error
          v.date(),
          {
            overrideSchema({ valibotSchema }) {
              if (valibotSchema.type === 'date') {
                return { type: 'string', format: 'date-time' };
              }
            },
          },
          createContext()
        )
      ).toStrictEqual({
        type: 'string',
        format: 'date-time',
      });
    });
  });
});

describe('CodeRabbit recursive conversion regressions', () => {
  test('preserves child Ref identity for reference overrides', () => {
    let child: v.GenericSchema = v.never();
    const schema = v.recursive((self) => {
      child = self;
      return v.object({ child: v.optional(self) });
    });
    const result = toJsonSchema(schema, {
      overrideRef: ({ valibotSchema }) =>
        valibotSchema === child ? '#/external/child' : undefined,
    });
    const definition = Object.values(result.$defs ?? {})[0];
    expect(definition.properties?.child.$ref).toBe('#/external/child');
  });

  test('does not emit Draft-07 constraints as ignored Ref siblings', () => {
    const schema = v.recursive((self) =>
      v.object({
        child: v.optional(v.pipe(self, v.metadata({ minProperties: 2 }))),
      })
    );
    const result = toJsonSchema(schema, { target: 'draft-07' });
    const definition = Object.values(result.$defs ?? {})[0];
    const child = definition.properties?.child;
    expect(child).toBeDefined();
    expect(JSON.stringify(child)).toContain('"minProperties":2');
    expect(child?.$ref !== undefined && child.minProperties !== undefined).toBe(
      false
    );
  });

  test('preserves an empty configured definition ID', () => {
    const schema = v.recursive((self) => v.object({ child: v.optional(self) }));
    const result = toJsonSchema(schema, { definitions: { '': schema } });
    expect(result.$ref).toBe('#/$defs/');
    expect(Object.keys(result.$defs ?? {})).toStrictEqual(['']);
    expect(result.$defs?.[''].properties?.child.$ref).toBe('#/$defs/');
  });

  test('registers named mutual targets before converting parents', () => {
    const group = v.mutualRecursive((ref) => ({
      parent: v.object({ child: ref('child') }),
      child: v.string(),
    }));
    const result = toJsonSchema(group.parent, { definitions: group });
    expect(Object.keys(result.$defs ?? {}).sort()).toStrictEqual([
      'child',
      'parent',
    ]);
    expect(result.$defs?.parent.properties?.child.$ref).toBe('#/$defs/child');
  });

  test('serializes a recursive __proto__ definition as an own property', () => {
    const schema = v.recursive((self) => v.object({ child: v.optional(self) }));
    const result = toJsonSchema(schema, {
      definitions: { ['__proto__']: schema },
    });
    expect(result.$ref).toBe('#/$defs/__proto__');
    expect(Object.hasOwn(result.$defs ?? {}, '__proto__')).toBe(true);
    expect(JSON.parse(JSON.stringify(result)).$defs).toHaveProperty(
      '__proto__'
    );
  });
});
