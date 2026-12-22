/**
 * Araç girdi şemalarını her MCP istemcisinin kabul ettiği sade bir JSON Schema alt kümesine indirger.
 * Gemini (Antigravity) tuple `items` dizilerini, `type` dizilerini, `exclusiveMinimum`, `additionalProperties`
 * gibi anahtarları reddedebiliyor; tek bir uyumsuz şema sunucunun tüm araçlarını kullanılamaz yapıyor.
 * Girdiler yine zod ile tam doğrulanır; burada sadece modele gösterilen tarif sadeleşir.
 */
export type JsonSchema = Record<string, unknown>;

/** Çıktıda izin verilen anahtarlar (Gemini Schema alt kümesi). */
export const PORTABLE_KEYS = new Set([
  'type',
  'description',
  'enum',
  'properties',
  'required',
  'items',
  'minItems',
  'maxItems',
  'minimum',
  'maximum',
  'minLength',
  'maxLength',
  'pattern',
  'format',
  'nullable',
  'anyOf',
]);

const isObj = (v: unknown): v is JsonSchema => !!v && typeof v === 'object' && !Array.isArray(v);

const joinDesc = (...parts: unknown[]) => {
  const list = [...new Set(parts.filter((p): p is string => typeof p === 'string' && p.length > 0))];
  return list.length ? list.join('; ') : undefined;
};

/** Tuple elemanlarını tek bir `items` şemasına çevirir (aynıysa kendisi, değilse anyOf). */
function tupleItems(elements: unknown[]): JsonSchema {
  const unique = new Map<string, JsonSchema>();
  for (const e of elements) {
    const p = portableSchema(e);
    unique.set(JSON.stringify(p), p);
  }
  const list = [...unique.values()];
  return list.length === 1 ? list[0] : { anyOf: list };
}

/** anyOf: null dalı nullable olur, sabit değer birlikleri enum/açıklamaya döner, tek dal düzleşir. */
function portableAnyOf(src: JsonSchema): JsonSchema {
  const branches = (src.anyOf as unknown[]).filter(isObj);
  const nullable = branches.some((b) => b.type === 'null');
  const rest = branches.filter((b) => b.type !== 'null');
  let out: JsonSchema;
  if (rest.length > 1 && rest.every((b) => b.const !== undefined && typeof b.const === typeof rest[0].const)) {
    const values = rest.map((b) => b.const);
    if (typeof values[0] === 'string') out = { type: 'string', enum: values };
    else {
      // Gemini enum'u sadece string'de kabul ediyor; sayı seçenekleri açıklamaya yazılır.
      const ints = values.every((v) => Number.isInteger(v));
      out = { type: ints ? 'integer' : 'number', description: `Değerlerden biri: ${values.join(', ')}` };
    }
  } else if (rest.length === 1) out = portableSchema(rest[0]);
  else out = { anyOf: rest.map(portableSchema) };
  const description = joinDesc(out.description, src.description);
  if (description) out.description = description;
  if (nullable) out.nullable = true;
  return out;
}

export function portableSchema(schema: unknown): JsonSchema {
  if (!isObj(schema)) return {};
  if (Array.isArray(schema.anyOf)) return portableAnyOf(schema);
  const out: JsonSchema = {};

  if (Array.isArray(schema.type)) {
    const types = schema.type.filter((t) => t !== 'null');
    if (types.length !== schema.type.length) out.nullable = true;
    if (types.length === 1) out.type = types[0];
    else out.anyOf = types.map((t) => ({ type: t }));
  }

  if (schema.const !== undefined) {
    if (typeof schema.const === 'string') out.enum = [schema.const];
    else out.description = joinDesc(schema.description, `Değer: ${schema.const}`);
  }

  if (typeof schema.exclusiveMinimum === 'number' && schema.minimum === undefined) out.minimum = schema.exclusiveMinimum;
  if (typeof schema.exclusiveMaximum === 'number' && schema.maximum === undefined) out.maximum = schema.exclusiveMaximum;

  if (Array.isArray(schema.prefixItems)) out.items = tupleItems(schema.prefixItems);
  else if (Array.isArray(schema.items)) out.items = tupleItems(schema.items);
  else if (isObj(schema.items)) out.items = portableSchema(schema.items);

  if (isObj(schema.properties))
    out.properties = Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, portableSchema(v)]));
  else if (isObj(schema.additionalProperties)) {
    // Serbest anahtarlı nesne (z.record): değer tipi açıklamaya yazılır.
    const v = portableSchema(schema.additionalProperties);
    const valueType = `${v.type ?? 'değer'}${v.nullable ? ' veya null' : ''}`;
    out.description = joinDesc(out.description ?? schema.description, `Serbest anahtarlı nesne: anahtar → ${valueType}`);
  }

  for (const [k, v] of Object.entries(schema)) if (PORTABLE_KEYS.has(k) && !(k in out)) out[k] = v;
  // z.number().int() her tam sayıya ±MAX_SAFE_INTEGER sınırı ekler; bilgi taşımaz.
  for (const k of ['minimum', 'maximum'])
    if (typeof out[k] === 'number' && Math.abs(out[k] as number) === Number.MAX_SAFE_INTEGER) delete out[k];
  return out;
}
