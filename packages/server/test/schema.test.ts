import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ProjectStore } from '../src/store.js';
import { ViewerBridge } from '../src/viewer/bridge.js';
import { createMcpServer, INSTRUCTIONS } from '../src/server.js';
import { PORTABLE_KEYS, portableSchema, type JsonSchema } from '../src/tools/portable-schema.js';

const tmp = () => mkdtempSync(path.join(tmpdir(), 'barm3-'));
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

async function connect() {
  const store = new ProjectStore(tmp());
  const server = createMcpServer({ store, bridge: new ViewerBridge(store, tmp()) });
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(serverT), client.connect(clientT)]);
  return { client, store, close: () => client.close() };
}

/** Gemini'nin reddettiği yapıları arar; bulunanları "yol: sorun" olarak döndürür. */
function portabilityProblems(schema: JsonSchema, at: string, out: string[] = []): string[] {
  for (const [k, v] of Object.entries(schema)) {
    if (!PORTABLE_KEYS.has(k)) out.push(`${at}: izinsiz anahtar ${k}`);
    if (k === 'type' && typeof v !== 'string') out.push(`${at}: type dizi`);
    if (k === 'items' && Array.isArray(v)) out.push(`${at}: tuple items`);
    if (k === 'enum' && schema.type !== 'string') out.push(`${at}: string olmayan enum`);
  }
  if (schema.type === 'array' && !schema.items) out.push(`${at}: items'sız dizi`);
  for (const [k, v] of Object.entries((schema.properties ?? {}) as Record<string, JsonSchema>)) portabilityProblems(v, `${at}.${k}`, out);
  if (schema.items && !Array.isArray(schema.items)) portabilityProblems(schema.items as JsonSchema, `${at}[]`, out);
  for (const [i, b] of ((schema.anyOf ?? []) as JsonSchema[]).entries()) portabilityProblems(b, `${at}|${i}`, out);
  return out;
}

test('portableSchema: tuple, nullable, sayı sabitleri, exclusiveMinimum, kayıt', () => {
  assert.deepEqual(
    portableSchema({ type: 'array', items: [{ type: 'number' }, { type: 'number' }, { type: 'number' }], additionalItems: false, minItems: 3, maxItems: 3 }),
    { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
  );
  assert.deepEqual(portableSchema({ type: 'array', prefixItems: [{ type: 'integer' }, { type: 'string' }] }).items, {
    anyOf: [{ type: 'integer' }, { type: 'string' }],
  });
  assert.deepEqual(portableSchema({ type: ['string', 'null'], description: 'x' }), { type: 'string', nullable: true, description: 'x' });
  assert.deepEqual(portableSchema({ anyOf: [{ type: 'string', description: 'renk' }, { type: 'null' }], description: 'null = sil' }), {
    type: 'string',
    description: 'renk; null = sil',
    nullable: true,
  });
  assert.deepEqual(portableSchema({ anyOf: [{ type: 'number', const: 90 }, { type: 'number', const: -90 }] }), {
    type: 'integer',
    description: 'Değerlerden biri: 90, -90',
  });
  assert.deepEqual(portableSchema({ type: 'number', exclusiveMinimum: 0 }), { type: 'number', minimum: 0 });
  const rec = portableSchema({ type: 'object', propertyNames: { type: 'string' }, additionalProperties: { type: ['string', 'null'] } });
  assert.equal(rec.type, 'object');
  assert.match(String(rec.description), /anahtar → string veya null/);
  assert.equal(rec.additionalProperties, undefined);
});

test('tools/list: tüm araç şemaları taşınabilir alt kümede', async () => {
  const { client, close } = await connect();
  const { tools } = await client.listTools();
  assert.ok(tools.length >= 36, `araç sayısı ${tools.length}`);
  const problems = tools.flatMap((t) => portabilityProblems(t.inputSchema as JsonSchema, t.name));
  assert.deepEqual(problems, []);
  const from = (tools.find((t) => t.name === 'add_cubes')!.inputSchema as any).properties.cubes.items.properties.from;
  assert.deepEqual(from.items, { type: 'number' });
  assert.equal(from.minItems, 3);
  await close();
});

test('araç çağrıları hâlâ zod ile doğrulanır', async () => {
  const { client, store, close } = await connect();
  await client.callTool({ name: 'new_model', arguments: { name: 'probe', type: 'java_block' } });
  const ok = (await client.callTool({ name: 'add_cubes', arguments: { cubes: [{ from: [0, 0, 0], to: [4, 4, 4], color: 'red' }] } })) as any;
  assert.ok(!ok.isError, JSON.stringify(ok));
  assert.equal(store.project.cubes.length, 1);
  const bad = (await client.callTool({ name: 'add_cubes', arguments: { cubes: [{ from: [0, 0], to: [4, 4, 4], color: 'red' }] } })) as any;
  assert.ok(bad.isError);
  assert.equal(store.project.cubes.length, 1);
  store.flushSave();
  await close();
});

test('AGENTS.md sunucu talimatının birebir kopyasını içerir', () => {
  const agents = readFileSync(path.join(repoRoot, 'AGENTS.md'), 'utf8');
  assert.ok(agents.includes(INSTRUCTIONS), 'AGENTS.md, server.ts INSTRUCTIONS ile güncel değil');
  assert.ok(agents.includes('@[Geliştirici notları](CLAUDE.md)'));
});
