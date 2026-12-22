import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { DISPLAY_SLOTS, FACES, faceTexelSize, FORMATS, type FaceName } from '@barm3/shared';
import { assignChars } from '../inspect/slice.js';
import { applyNoise, applyRows, getLayer, tidyPaint, type Layer } from '../texture/paint.js';
import { checkColor, fmt, selectCubes, UserError } from '../store.js';
import { colorRef, defineTool, idList, target, vec3, type ToolContext } from './common.js';

const ORIENTATION = [
  'Yön (yüze dışarıdan bakarken, Minecraft/Blockbench ile aynı): ilk satır yüzün üstü, ilk karakter solu.',
  '- north/south/east/west: üst = +Y. north\'ta sol = +X, south\'ta sol = -X, east\'te sol = +Z (south), west\'te sol = -Z (north).',
  '- up: üst kenar = north (-Z), sol = west (-X). down: üst kenar = south (+Z), sol = west (-X).',
  'Yüz boyutu = küp boyutu (1 birim = 1 piksel): north/south genişlik×yükseklik, east/west derinlik×yükseklik, up/down genişlik×derinlik.',
].join('\n');

const facesArg = z
  .union([z.literal('all'), z.array(z.enum(FACES)).min(1)])
  .describe('"all" veya ["north","east",...]');

export const resolveFaces = (f: 'all' | FaceName[] | undefined): FaceName[] => (!f || f === 'all' ? [...FACES] : f);

export const layerArg = z
  .enum(['detail', 'material'])
  .describe('detail: elle çizim katmanı (üstte), material: desen katmanı (altta). Gölge en son otomatik uygulanır.');

export function registerTextureTools(server: McpServer, ctx: ToolContext) {
  const { store } = ctx;

  defineTool(
    server,
    ctx,
    'paint_face',
    [
      'Küp yüzlerine piksel deseni çizer (dokuya yazılır, küp sayısını artırmaz). Göz, ağız, düğme, tahta damarı, zırh çizgileri gibi detaylar için kullan.',
      ORIENTATION,
      'legend: karakter → renk; null o pikseli temizler (yüzün düz rengine döner). Lejantta olmayan karakterler ("." gibi) dokunulmadan kalır.',
      'offset [sütun, satır] deseni kaydırır. Desen yüze sığmazsa hata verir (clip=true ile kırpılır). Aynı deseni birden çok küpe/yüze uygulayabilirsin.',
    ].join('\n'),
    {
      target,
      faces: facesArg,
      rows: z.array(z.string()).min(1).max(256),
      legend: z.record(z.string().length(1), z.string().nullable()),
      offset: z.tuple([z.number().int(), z.number().int()]).optional(),
      clip: z.boolean().optional(),
      layer: layerArg.optional().describe('Varsayılan detail'),
    },
    ({ target: t, faces, rows, legend, offset, clip, layer }) => {
      const res = store.mutate(
        'paint_face',
        (p) => {
          for (const color of Object.values(legend)) if (color !== null) checkColor(p, color);
          const cubes = selectCubes(p, t);
          if (!cubes.length) throw new UserError('Seçiciye uyan küp yok.');
          const fs = resolveFaces(faces);
          let painted = 0;
          for (const cube of cubes)
            for (const face of fs) {
              const err = applyRows(cube, face, rows, legend, offset ?? [0, 0], !!clip, (layer ?? 'detail') as Layer);
              if (err) throw new UserError(err);
              painted++;
            }
          return { ids: cubes.map((c) => c.id), painted };
        },
        (r) => r.ids,
      );
      return { text: `paint_face: ${res.painted} yüz boyandı (${idList(res.ids)}).`, changed: res.ids };
    },
  );

  defineTool(
    server,
    ctx,
    'texture_noise',
    'Yüzlere rastgele renk pikselleri serpiştirerek Minecraft tarzı doğal doku verir (taş, toprak, deri...). Tohumlu: aynı seed aynı sonucu verir. Varsayılan olarak boyanmış piksellere dokunmaz; önce noise, sonra paint_face ile detay önerilir.',
    {
      target,
      faces: facesArg.optional(),
      colors: z.array(colorRef).min(1).describe('Serpiştirilecek renkler, ör. ["stone_dark","stone_light"]'),
      density: z.number().min(0).max(1).optional().describe('Piksel oranı, varsayılan 0.25'),
      seed: z.number().int().optional(),
      onlyUnpainted: z.boolean().optional().describe('Varsayılan true (aynı katmanda boyalı piksellere dokunmaz)'),
      layer: layerArg.optional().describe('Varsayılan material'),
    },
    ({ target: t, faces, colors, density, seed, onlyUnpainted, layer }) => {
      const res = store.mutate(
        'texture_noise',
        (p) => {
          for (const c of colors) checkColor(p, c);
          const cubes = selectCubes(p, t);
          if (!cubes.length) throw new UserError('Seçiciye uyan küp yok.');
          let pixels = 0;
          for (const cube of cubes)
            for (const face of resolveFaces(faces))
              pixels += applyNoise(cube, face, colors, density ?? 0.25, seed ?? 1, onlyUnpainted ?? true, (layer ?? 'material') as Layer);
          return { ids: cubes.map((c) => c.id), pixels };
        },
        (r) => r.ids,
      );
      return { text: `texture_noise: ${res.ids.length} küpte ${res.pixels} piksel boyandı.`, changed: res.ids };
    },
  );

  defineTool(
    server,
    ctx,
    'clear_paint',
    'Seçilen küplerin yüz boyasını siler. layer verilmezse iki katman da silinir.',
    { target, faces: facesArg.optional(), layer: layerArg.optional() },
    ({ target: t, faces, layer }) => {
      const ids = store.mutate(
        'clear_paint',
        (p) => {
          const cubes = selectCubes(p, t);
          for (const cube of cubes) {
            for (const l of layer ? [layer as Layer] : (['detail', 'material'] as Layer[])) {
              const px = getLayer(cube, l);
              if (px) for (const face of resolveFaces(faces)) delete px[face];
            }
            tidyPaint(cube);
          }
          return cubes.map((c) => c.id);
        },
        (ids) => ids,
      );
      return { text: `clear_paint: ${ids.length} küp.`, changed: ids };
    },
  );

  defineTool(
    server,
    ctx,
    'get_face',
    'Bir küp yüzünün piksellerini ASCII olarak verir (varsayılan: düz renk + malzeme + detay; gölge hariç). Yön kuralları paint_face ile aynı; lejant doğrudan paint_face\'e verilebilir. Görsel kontrol için view_texture daha iyidir.',
    { id: z.string(), face: z.enum(FACES), layer: layerArg.optional().describe('Sadece bu katman ("." = boş)') },
    ({ id, face, layer }) => {
      const cube = store.project.cubes.find((c) => c.id === id);
      if (!cube) throw new UserError(`Küp yok: ${id}`);
      const [cols, rows] = faceTexelSize(cube, face);
      if (!cols || !rows) return { text: `${id}.${face}: yüzün alanı yok (${cols}x${rows}).` };
      const base = cube.faceColors?.[face] ?? cube.color;
      const mat = getLayer(cube, 'material')?.[face];
      const det = getLayer(cube, 'detail')?.[face];
      const at = (r: number, c: number): string | null =>
        layer === 'material' ? (mat?.[r]?.[c] ?? null) : layer === 'detail' ? (det?.[r]?.[c] ?? null) : (det?.[r]?.[c] ?? mat?.[r]?.[c] ?? base);
      const colors = new Set<string>();
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const v = at(r, c);
        if (v) colors.add(v);
      }
      const chars = assignChars([...colors]);
      const lines = Array.from({ length: rows }, (_, r) =>
        Array.from({ length: cols }, (_, c) => {
          const v = at(r, c);
          return v ? chars.get(v)! : '.';
        }).join(''),
      );
      return {
        text: [
          `${id}.${face}: ${cols}x${rows} piksel, küp ${fmt(cube.from)}→${fmt(cube.to)}, düz renk ${base}`,
          ...lines,
          'Lejant: ' + [...chars].map(([c, ch]) => `${ch}=${c}${c === base ? ' (düz)' : ''}`).join(', '),
        ].join('\n'),
      };
    },
    { readOnly: true, logActivity: false },
  );

  defineTool(
    server,
    ctx,
    'set_display',
    [
      'Eşyanın elde/envanterde/yerde nasıl görüneceğini ayarlar (Blockbench "Display" sekmesi). java_item, java_block ve geckolib_item için.',
      `Yuvalar: ${DISPLAY_SLOTS.join(', ')}.`,
      'rotation derece, translation -80..80 birim, scale 0..4. Verilmeyen yuvalar Java\'da vanilla blok varsayılanlarını kullanır. reset=true seçilen yuvaları varsayılana döndürür.',
    ].join('\n'),
    {
      slots: z.array(z.enum(DISPLAY_SLOTS)).min(1),
      rotation: vec3.optional(),
      translation: vec3.optional(),
      scale: vec3.optional(),
      reset: z.boolean().optional(),
    },
    ({ slots, rotation, translation, scale, reset }) => {
      store.mutate('set_display', (p) => {
        if (p.type === 'geckolib_entity') throw new UserError('Canlı modellerinde display ayarı yok; eşya türleri için.');
        if (translation?.some((v) => v < -80 || v > 80)) throw new UserError('translation -80..80 aralığında olmalı.');
        if (scale?.some((v) => v < 0 || v > 4)) throw new UserError('scale 0..4 aralığında olmalı.');
        p.display ??= {};
        for (const slot of slots) {
          if (reset) {
            delete p.display[slot];
            continue;
          }
          const cur = p.display[slot] ?? { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [1, 1, 1] };
          p.display[slot] = { rotation: rotation ?? cur.rotation, translation: translation ?? cur.translation, scale: scale ?? cur.scale };
        }
        if (!Object.keys(p.display).length) delete p.display;
      });
      const d = store.project.display ?? {};
      return {
        text:
          `Display (${FORMATS[store.project.type].label}):\n` +
          (Object.entries(d).map(([s, v]) => `${s}: rot ${fmt(v.rotation)} tr ${fmt(v.translation)} sc ${fmt(v.scale)}`).join('\n') || '(varsayılanlar)'),
      };
    },
  );
}
