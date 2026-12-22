import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { frameGrid, type ViewName } from '@barm3/shared';
import { renderSlice } from '../inspect/slice.js';
import { fmt, selectCubes, UserError } from '../store.js';
import { axis, defineTool, target, type ToolContext } from './common.js';

const VIEWS = ['overview', 'front', 'back', 'left', 'right', 'top', 'bottom', 'iso', 'iso_back'] as const;

export function registerInspectTools(server: McpServer, ctx: ToolContext) {
  const { store, bridge } = ctx;

  defineTool(
    server,
    ctx,
    'render_view',
    [
      'Modelin görüntüsünü PNG olarak döndürür (izleyici sekmesi veya görünmez tarayıcı ile).',
      'overview (varsayılan): 2x2 front/right/top/iso. front = north (-Z) tarafından bakış; canlının sağı (-X) görüntünün solunda.',
      'Ortografik kamera; zemin ızgarası 1 birim, kalın çizgiler 16 birim (1 blok). highlight ile seçili küpler turuncu çerçeveyle vurgulanır.',
    ].join('\n'),
    {
      view: z.enum(VIEWS).optional(),
      size: z.number().int().min(256).max(1600).optional().describe('Kenar uzunluğu px, varsayılan 768'),
      highlight: target.optional(),
      showBones: z.boolean().optional().describe('Kemik pivotlarını göster'),
      edges: z.boolean().optional().describe('Küp kenar çizgileri (varsayılan true). Oyundaki görünüm için false.'),
      animation: z.string().optional().describe('Bu animasyonun pozuyla çiz'),
      time: z.number().min(0).optional().describe('Tek kare zamanı (saniye), varsayılan 0'),
      frames: z.number().int().min(2).max(12).optional().describe('Animasyon boyunca eşit aralıklı kareler (film şeridi); view verilmezse "right"'),
      focus: target.optional().describe('Kamerayı sadece bu küplere sığdır (yakın çekim, ör. {"bone":"head"})'),
    },
    async ({ view, size, highlight, showBones, edges, animation, time, frames, focus }) => {
      const p = store.project;
      if (animation && !p.animations?.some((a) => a.name === animation)) throw new UserError(`Animasyon yok: ${animation}`);
      if ((time !== undefined || frames) && !animation) throw new UserError('time/frames için animation gerekli.');
      const ids = highlight ? selectCubes(p, highlight).map((c) => c.id) : undefined;
      const s = size ?? 768;
      const focusIds = focus ? selectCubes(p, focus).map((c) => c.id) : undefined;
      if (focusIds && !focusIds.length) throw new UserError('focus seçicisine uyan küp yok.');
      const v = (view ?? (frames ? 'right' : 'overview')) as ViewName;
      if (frames && v === 'overview') throw new UserError('Film şeridi tek bir görüş açısıyla çizilir; overview yerine ör. right veya iso ver.');
      let width = s;
      let height = s;
      if (frames) {
        const { cols, rows } = frameGrid(frames);
        height = rows * Math.round((s / cols) * 0.75);
      }
      const image = await bridge.render({
        view: v,
        animation,
        time,
        frames,
        focus: focusIds,
        width,
        height,
        highlight: ids,
        showBones: showBones ?? false,
        showGrid: true,
        edges: edges ?? true,
      });
      const anim = animation ? ` ${animation}${frames ? ` ${frames} kare` : ` t=${time ?? 0}s`}` : '';
      return { text: `render ${v}${anim} (${s}px)${ids ? `, ${ids.length} küp vurgulu` : ''}`, image };
    },
    { readOnly: true },
  );

  defineTool(
    server,
    ctx,
    'get_slice',
    'Modelin tek hücre kalınlığındaki kesitini ASCII ızgara olarak verir (dönüşler dahil). Yön kuralları draw_layer ile aynıdır; çıktıdaki lejant doğrudan draw_layer\'a verilebilir.',
    { axis, index: z.number().int().describe('Hücre koordinatı; kesit [index, index+1) aralığının ortasından alınır'), bone: z.string().optional() },
    ({ axis: ax, index, bone }) => ({ text: renderSlice(store.project, ax, index, bone) }),
    { readOnly: true, logActivity: false },
  );

  defineTool(
    server,
    ctx,
    'list_cubes',
    'Küpleri id, kemik, renk, from/to ve varsa dönüşleriyle listeler.',
    { target: target.optional().describe('Varsayılan: tümü'), limit: z.number().int().min(1).max(2000).optional().describe('Varsayılan 200') },
    ({ target: t, limit }) => {
      const p = store.project;
      const cubes = t ? selectCubes(p, t) : p.cubes;
      const max = limit ?? 200;
      const lines = cubes.slice(0, max).map((c) => {
        let s = `${c.id} ${c.name}${c.voxel ? '(v)' : ''} [${c.bone ?? '-'}] ${c.color} ${fmt(c.from)}→${fmt(c.to)}`;
        if (c.faceColors) s += ` faces${JSON.stringify(c.faceColors)}`;
        if (c.rotation) s += ` rot${fmt(c.rotation)}@${fmt(c.origin ?? [(c.from[0] + c.to[0]) / 2, (c.from[1] + c.to[1]) / 2, (c.from[2] + c.to[2]) / 2])}`;
        if (c.inflate) s += ` inflate ${c.inflate}`;
        return s;
      });
      if (cubes.length > max) lines.push(`… +${cubes.length - max} küp daha`);
      return { text: `${cubes.length} küp ((v) = voxel küpü)\n${lines.join('\n')}` };
    },
    { readOnly: true, logActivity: false },
  );
}
