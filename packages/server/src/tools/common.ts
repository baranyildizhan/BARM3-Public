import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { FACES, type Project } from '@barm3/shared';
import { fmt, UserError, type ProjectStore } from '../store.js';
import type { ViewerBridge } from '../viewer/bridge.js';
import { modelBounds } from '../inspect/bounds.js';
import { portableSchema } from './portable-schema.js';

export interface ToolContext {
  store: ProjectStore;
  bridge: ViewerBridge;
}

export interface ToolOutput {
  text: string;
  /** İzleyicide vurgulanacak küp id'leri */
  changed?: string[];
  /** base64 PNG */
  image?: string;
}

// ---- ortak şemalar ----

export const vec3 = z.tuple([z.number(), z.number(), z.number()]);
export const intVec3 = z.tuple([z.number().int(), z.number().int(), z.number().int()]);
export const axis = z.enum(['x', 'y', 'z']);
export const boneName = z.string().regex(/^[A-Za-z0-9_.-]+$/, 'Kemik adı: harf, rakam, _ . -');
export const colorRef = z.string().describe('Palet rengi adı (ör. "wood") veya "#rrggbb"');

export const faceColors = z
  .object(Object.fromEntries(FACES.map((f) => [f, colorRef.optional()])) as Record<(typeof FACES)[number], z.ZodOptional<z.ZodString>>)
  .describe('Yüz bazında renk; verilmeyen yüzler küpün ana rengini kullanır');

export const target = z
  .object({
    ids: z.array(z.string()).optional().describe('Küp id listesi, ör. ["c3","c7"]'),
    bone: z.string().optional().describe('Sadece bu kemikteki küpler'),
    boneTree: z.string().optional().describe('Bu kemik ve tüm alt kemiklerindeki küpler'),
    color: z.string().optional().describe('Ana rengi bu olan küpler'),
    box: z.object({ from: vec3, to: vec3 }).optional().describe('Köşe koordinatlı kutu'),
    boxMode: z.enum(['intersect', 'inside']).optional().describe('intersect (varsayılan): kutuya giren; inside: tamamen içinde olan'),
    all: z.boolean().optional().describe('Tüm küpler'),
  })
  .describe('Küp seçici; verilen alanlar AND ile birleşir');

export const voxelMode = z
  .enum(['overwrite', 'empty_only', 'existing_only'])
  .optional()
  .describe('overwrite (varsayılan) | empty_only: sadece boş hücrelere | existing_only: sadece dolu hücreleri boya');

// ---- yardımcılar ----

export function modelSummary(p: Project): string {
  const b = modelBounds(p);
  const bounds = b ? `sınırlar ${fmt(b.from)} → ${fmt(b.to)}` : 'boş';
  return `Model "${p.name}": ${p.cubes.length} küp, ${p.bones.length} kemik, ${bounds}`;
}

export function idList(ids: string[], max = 30): string {
  if (!ids.length) return '-';
  return ids.length > max ? `${ids.slice(0, max).join(',')} …(+${ids.length - max})` : ids.join(',');
}

type ToolHandler<S extends z.ZodRawShape> = (args: z.infer<z.ZodObject<S>>) => Promise<ToolOutput> | ToolOutput;

/** Sunucu başına, istemcilere gösterilecek taşınabilir araç tanımları. */
const toolLists = new WeakMap<McpServer, Tool[]>();

/**
 * tools/list cevabını taşınabilir şemalarla (portable-schema.ts) değiştirir. Tüm araçlar kaydedildikten sonra
 * çağrılır; çağrıların doğrulaması yine SDK'nın zod şemalarıyla yapılır.
 */
export function servePortableToolList(server: McpServer) {
  server.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: toolLists.get(server) ?? [] }));
}

/** Tool kaydı: hata yakalama, izleyiciye aktivite bildirimi ve standart yanıt biçimi. */
export function defineTool<S extends z.ZodRawShape>(
  server: McpServer,
  ctx: ToolContext,
  name: string,
  description: string,
  shape: S,
  handler: ToolHandler<S>,
  opts: { readOnly?: boolean; logActivity?: boolean } = {},
) {
  const annotations = { readOnlyHint: opts.readOnly ?? false };
  if (!toolLists.has(server)) toolLists.set(server, []);
  toolLists.get(server)!.push({
    name,
    description,
    inputSchema: portableSchema(z.toJSONSchema(z.object(shape), { io: 'input' })) as Tool['inputSchema'],
    annotations,
  });
  server.registerTool(
    name,
    { description, inputSchema: shape, annotations },
    (async (args: z.infer<z.ZodObject<S>>) => {
      try {
        const out = await handler(args);
        if (opts.logActivity !== false)
          ctx.bridge.logActivity({ time: Date.now(), tool: name, summary: out.text.split('\n')[0].slice(0, 200), ok: true }, out.changed);
        const content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }> = [];
        if (out.image) content.push({ type: 'image', data: out.image, mimeType: 'image/png' });
        content.push({ type: 'text', text: out.text });
        return { content };
      } catch (e) {
        const message = e instanceof UserError ? e.message : `Beklenmeyen hata: ${(e as Error).stack ?? e}`;
        ctx.bridge.logActivity({ time: Date.now(), tool: name, summary: message.split('\n')[0].slice(0, 200), ok: false });
        return { isError: true, content: [{ type: 'text' as const, text: `HATA: ${message}` }] };
      }
    }) as never,
  );
}
