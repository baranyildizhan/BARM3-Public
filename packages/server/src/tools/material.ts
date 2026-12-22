import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { FACES, faceTexelSize, type Project, type Vec3 } from '@barm3/shared';
import { buildAtlas } from '../texture/atlas.js';
import { colorResolver, createComposer, type RGB } from '../texture/compose.js';
import { netLayout, netToFace } from '../texture/net.js';
import { getLayer, layerPixels, tidyPaint, type Layer } from '../texture/paint.js';
import { forEachFacePixel, sampleMaterial, sampleStroke, surfaceSampler, type PatternOptions } from '../texture/patterns.js';
import { encodePng } from '../texture/png.js';
import { textureStats } from '../texture/stats.js';
import { checkColor, selectCubes, UserError } from '../store.js';
import { colorRef, defineTool, idList, target, vec3, type ToolContext } from './common.js';
import { layerArg, resolveFaces } from './texture.js';

const facesArg = z.union([z.literal('all'), z.array(z.enum(FACES)).min(1)]).describe('"all" veya ["north","up",...]');
const rampArg = z
  .union([z.string(), z.array(colorRef).min(2)])
  .describe('define_ramp ile tanımlanmış rampa adı ya da koyudan açığa renk listesi');

/** Rampa adını ya da listesini doğrulanmış renk listesine çevirir. */
function resolveRamp(p: Project, ramp: string | string[], min = 2): string[] {
  const list = typeof ramp === 'string' ? p.ramps?.[ramp] : ramp;
  if (!list) throw new UserError(`Rampa yok: "${ramp}". Mevcut: ${Object.keys(p.ramps ?? {}).join(', ') || '(yok)'} — define_ramp ile tanımla.`);
  if (list.length < min) throw new UserError(`Rampa en az ${min} renk olmalı.`);
  for (const c of list) checkColor(p, c);
  return list;
}

const DEFAULT_SCALE = { cobble: 5, bricks: 4, planks: 4, speckle: 2 } as const;

export function registerMaterialTools(server: McpServer, ctx: ToolContext) {
  const { store } = ctx;

  defineTool(
    server,
    ctx,
    'define_ramp',
    'Renk rampası tanımlar: koyudan açığa sıralı 2-8 renk (palet adı veya #hex). texture_pattern ve paint_stroke rampaları kullanır; gölge rampa renklerini rampada bir-iki adım kaydırır (palet küçük kalır). Taş için ~6 ton, koyudan açığa hafif ton kayması (soğuk gri → sıcak açık), siyaha yakın ton yok. Adı glow_ veya emissive ile başlayan rampa ışık saçar, gölgelenmez (redstone, göz, lav).',
    {
      name: z.string().regex(/^[a-z][a-z0-9_]*$/),
      colors: z.array(colorRef).min(2).max(8).describe('koyudan açığa'),
    },
    ({ name, colors }) => {
      store.mutate('define_ramp', (p) => {
        for (const c of colors) checkColor(p, c);
        p.ramps = { ...p.ramps, [name]: colors };
      });
      return { text: `Rampa "${name}": ${colors.join(' → ')}` };
    },
  );

  defineTool(
    server,
    ctx,
    'texture_pattern',
    [
      'MALZEME katmanına 3B desen üretir. Desen modelin 3B koordinatlarında hesaplandığı için köşelerden ve komşu küpler arasından kesintisiz geçer.',
      '- cobble: düzensiz yuvarlak kayalar (Voronoi): aralarında 1 px derz (köşelerde en koyu, gerisi bir ton açık), ışık yukarıdan (üst kenar açık, alt iç kenar koyu), içi kümeli küçük lekeli. variants ile taşların bir kısmı sıcak/soğuk varyant rampayla boyanır. Taş, kaya, golem gövdesi.',
      '- bricks: kaydırmalı tuğla sıraları. - planks: yatay tahtalar ve damar. - speckle: taban gürültü + benekler (cevher, liken, toz).',
      'ramp koyudan açığa: [0] derz/çizgi, [1] gölge (cobble: 6+ tonda [0..1] derz), ortadakiler taban tonları, [son] ışık. scale taş/tuğla boyu (birim).',
      'glow (cobble için): derzlerin bir kısmı kızgın çatlağa dönüşür (redstone, lav, büyü); çatlak hep derzin üstünden gider. amount rastgele derz oranı (minY/maxY yükseklik aralığı, upBias yukarı bakan yüzleri tercih eder). paths ile ana çatlak güzergâhı ver: yolun width yakınındaki derzler kızar (sırt omurgası, omuza inen kollar; paint_stroke gibi taşın ortasından geçmez).',
      'Elle detay (göz, ağız) için sonra paint_face/paint_stroke kullan; detay katmanı malzemenin üstünde kalır, desen yenilense de silinmez.',
    ].join('\n'),
    {
      target,
      faces: facesArg.optional(),
      pattern: z.enum(['cobble', 'bricks', 'planks', 'speckle']),
      ramp: rampArg,
      scale: z.number().min(1).max(32).optional().describe('Varsayılan cobble 5, bricks 4, planks 4, speckle 2'),
      seed: z.number().int().optional(),
      variation: z.number().min(0).max(1).optional().describe('Taban tonunda kümeli değişim, varsayılan 0.6'),
      outline: z.boolean().optional().describe('Derz/dış çizgi, varsayılan true'),
      bevel: z.boolean().optional().describe('Işıklı üst / gölgeli alt kenar, varsayılan true'),
      density: z.number().min(0).max(1).optional().describe('speckle benek yoğunluğu, varsayılan 0.3'),
      glow: z
        .object({
          ramp: rampArg,
          amount: z.number().min(0).max(1).optional().describe('Kızgın derz oranı, varsayılan 0.35'),
          width: z.number().min(0.5).max(6).optional().describe('paths koridorunun yarı genişliği (birim), varsayılan 2'),
          minY: z.number().optional(),
          maxY: z.number().optional(),
          upBias: z.number().min(0).max(1).optional().describe('Varsayılan 0.5'),
          paths: z.array(z.array(vec3).min(2).max(64)).max(16).optional().describe('Ana çatlak güzergâhları (model uzayında, yüzeye yakın noktalar)'),
        })
        .optional(),
      variants: z
        .array(z.object({ ramp: rampArg, share: z.number().min(0).max(1).describe('Bu rampayı alan taş oranı') }))
        .max(4)
        .optional()
        .describe('cobble: ana rampayla aynı uzunlukta varyant rampalar (ör. sıcak ve soğuk taş); renk çeşitliliği'),
      layer: layerArg.optional().describe('Varsayılan material'),
    },
    (a) => {
      const res = store.mutate(
        'texture_pattern',
        (p) => {
          const cubes = selectCubes(p, a.target);
          if (!cubes.length) throw new UserError('Seçiciye uyan küp yok.');
          const opts: PatternOptions = {
            pattern: a.pattern,
            ramp: resolveRamp(p, a.ramp, 3),
            scale: a.scale ?? DEFAULT_SCALE[a.pattern],
            seed: a.seed ?? 1,
            variation: a.variation ?? 0.6,
            outline: a.outline ?? true,
            bevel: a.bevel ?? true,
            density: a.density ?? 0.3,
            glow: a.glow && {
              ramp: resolveRamp(p, a.glow.ramp, 2),
              amount: a.glow.amount ?? 0.35,
              width: a.glow.width ?? 2,
              minY: a.glow.minY,
              maxY: a.glow.maxY,
              upBias: a.glow.upBias ?? 0.5,
              paths: a.glow.paths,
            },
            variants: a.variants?.map((v) => ({ ramp: resolveRamp(p, v.ramp, 3), share: v.share })),
          };
          for (const v of opts.variants ?? [])
            if (v.ramp.length !== opts.ramp.length) throw new UserError(`Varyant rampası ana rampayla aynı uzunlukta olmalı (${opts.ramp.length}).`);
          const sample = surfaceSampler(p);
          let pixels = 0;
          for (const cube of cubes)
            for (const face of resolveFaces(a.faces)) {
              const [cols, rows] = faceTexelSize(cube, face);
              if (!cols || !rows) continue;
              const px = layerPixels(cube, (a.layer ?? 'material') as Layer, face);
              pixels += forEachFacePixel(cube, face, (c, r) => sampleMaterial(opts, sample(cube, face, c, r)), px);
            }
          for (const cube of cubes) tidyPaint(cube);
          return { ids: cubes.map((c) => c.id), pixels };
        },
        (r) => r.ids,
      );
      return { text: `texture_pattern ${a.pattern}: ${res.ids.length} küpte ${res.pixels} piksel. Kontrol için view_texture veya render_view edges:false.`, changed: res.ids };
    },
  );

  defineTool(
    server,
    ctx,
    'paint_stroke',
    [
      '3B fırça: model uzayında verilen yol (path, en az 2 nokta) boyunca yüzeye çizgi çizer; çizgi birden çok yüzü ve küpü kesintisiz geçer.',
      'Noktaları modelin yüzeyine yakın ver (ör. sırt için üst yüzeyin y değeri). width yarı genişlik (birim); rampanın SON rengi çizginin merkezine, ilk rengi kenarına gelir (kızgın çatlak, yara izi, şerit).',
      'jitter çizgiye doğal titreklik verir (0 = düz).',
    ].join('\n'),
    {
      path: z.array(vec3).min(2).max(64),
      width: z.number().min(0.3).max(8).optional().describe('Varsayılan 1.5'),
      ramp: rampArg.optional(),
      color: colorRef.optional().describe('ramp yerine tek renk'),
      jitter: z.number().min(0).max(1).optional().describe('Varsayılan 0.4'),
      seed: z.number().int().optional(),
      target: target.optional().describe('Varsayılan tüm küpler'),
      faces: facesArg.optional(),
      layer: layerArg.optional().describe('Varsayılan detail'),
    },
    (a) => {
      const res = store.mutate(
        'paint_stroke',
        (p) => {
          if (!a.ramp && !a.color) throw new UserError('ramp veya color ver.');
          const ramp = a.ramp ? resolveRamp(p, a.ramp, 1) : [checkColor(p, a.color!)];
          const cubes = a.target ? selectCubes(p, a.target) : p.cubes;
          const sample = surfaceSampler(p);
          const opts = { path: a.path as Vec3[], width: a.width ?? 1.5, ramp, jitter: a.jitter ?? 0.4, seed: a.seed ?? 1 };
          let pixels = 0;
          const touched: string[] = [];
          for (const cube of cubes) {
            let n = 0;
            for (const face of resolveFaces(a.faces)) {
              const [cols, rows] = faceTexelSize(cube, face);
              if (!cols || !rows) continue;
              const layer = (a.layer ?? 'detail') as Layer;
              const existing = getLayer(cube, layer)?.[face];
              const px = existing ?? layerPixels(cube, layer, face);
              n += forEachFacePixel(cube, face, (c, r) => sampleStroke(opts, sample(cube, face, c, r)), px);
            }
            tidyPaint(cube);
            if (n) touched.push(cube.id);
            pixels += n;
          }
          return { touched, pixels };
        },
        (r) => r.touched,
      );
      if (!res.pixels) return { text: 'paint_stroke: yol hiçbir yüzeye değmedi. Noktaları yüzeye daha yakın ver (get_model_info sınırlarına bak).' };
      return { text: `paint_stroke: ${res.touched.length} küpte (${idList(res.touched)}) ${res.pixels} piksel.`, changed: res.touched };
    },
  );

  defineTool(
    server,
    ctx,
    'paint_net',
    [
      'Bir küpün TÜM yüzlerini tek ASCII ızgarayla boyar (açılım). Köşeleri dönen detaylar için (kemer, şerit, kaynak dikişi).',
      'Açılım (view_texture ile aynı): orta şerit [north][west][south][east] soldan sağa kesintisiz sarılır; up south\'un üstünde, down altında.',
      'Boyutlar (w=genişlik x, h=yükseklik y, d=derinlik z): toplam (2w+2d) × (2d+h). Orta şerit d. satırdan başlar; north x=0, west x=w, south x=w+d, east x=2w+d; up (w+d, 0), down (w+d, d+h).',
      'Yüz dışına düşen karakterler ve lejantta olmayanlar ("." gibi) atlanır.',
    ].join('\n'),
    {
      target,
      rows: z.array(z.string()).min(1).max(256),
      legend: z.record(z.string().length(1), z.string().nullable()),
      layer: layerArg.optional().describe('Varsayılan detail'),
    },
    ({ target: t, rows, legend, layer }) => {
      const res = store.mutate(
        'paint_net',
        (p) => {
          for (const c of Object.values(legend)) if (c !== null) checkColor(p, c);
          const cubes = selectCubes(p, t);
          if (!cubes.length) throw new UserError('Seçiciye uyan küp yok.');
          const layout = netLayout(cubes[0]);
          if (cubes.some((c) => netLayout(c).width !== layout.width || netLayout(c).height !== layout.height))
            throw new UserError('paint_net için seçilen küplerin boyutları aynı olmalı.');
          let pixels = 0;
          for (const cube of cubes) {
            rows.forEach((row, y) =>
              [...row].forEach((ch, x) => {
                if (!(ch in legend)) return;
                const hit = netToFace(layout, x, y);
                if (!hit) return;
                layerPixels(cube, (layer ?? 'detail') as Layer, hit.face)[hit.r][hit.c] = legend[ch];
                pixels++;
              }),
            );
            tidyPaint(cube);
          }
          return { ids: cubes.map((c) => c.id), pixels, layout };
        },
        (r) => r.ids,
      );
      return { text: `paint_net: ${res.ids.length} küp, ${res.pixels} piksel (açılım ${res.layout.width}x${res.layout.height}).`, changed: res.ids };
    },
  );

  defineTool(
    server,
    ctx,
    'set_shading',
    [
      'Dokuya otomatik gölge işler (en son katman; dışa aktarılan dokuya da yazılır, boyamayı değiştirmez):',
      '- ao: ortam gölgesi; başka küplerin altında/yanında kalan yerler kararır (kafanın altı, kol içleri, gövde-bacak birleşimi).',
      '- light: yukarı bakan yüzler hafif açık, aşağı bakanlar koyu; yan yüzlerde yukarıdan aşağı hafif geçiş.',
      '- edges: yan yüzlerin üst kenarı parlak, alt kenarı koyu (pixel-art kenar vurgusu).',
      'Rampa renkleri rampada adım atarak gölgelenir (ara ton üretilmez); glow_/emissive_ rampalar gölgelenmez.',
      'Değerler 0..1. İlk açılışta varsayılan ao 0.6, light 0.5, edges 0.4. Geometri değişince gölge otomatik yeniden hesaplanır.',
    ].join('\n'),
    {
      enabled: z.boolean().optional(),
      ao: z.number().min(0).max(1).optional(),
      light: z.number().min(0).max(1).optional(),
      edges: z.number().min(0).max(1).optional(),
    },
    ({ enabled, ao, light, edges }) => {
      store.mutate('set_shading', (p) => {
        const cur = p.shading ?? { enabled: true, ao: 0.6, light: 0.5, edges: 0.4 };
        p.shading = { enabled: enabled ?? true, ao: ao ?? cur.ao, light: light ?? cur.light, edges: edges ?? cur.edges };
      });
      const s = store.project.shading!;
      return { text: `Gölge ${s.enabled ? 'açık' : 'kapalı'}: ao ${s.ao}, light ${s.light}, edges ${s.edges}` };
    },
  );

  defineTool(
    server,
    ctx,
    'view_texture',
    [
      'Dokuyu yakından gösterir (PNG). Varsayılan: seçilen küplerin açılımları büyütülmüş, yüz sınırları çizgili.',
      'Açılım düzeni: orta şerit [north][west][south][east] (soldan sağa kesintisiz), up south\'un üstünde, down altında. Her yüz paint_face yönünde (ilk satır üst, ilk sütun sol).',
      'layer: final (varsayılan; gölge dahil, dışa aktarılacak hali), material veya detail (boş pikseller damalı). atlas=true tüm doku atlasını gösterir.',
    ].join('\n'),
    {
      target: target.optional().describe('Varsayılan tüm küpler (en fazla 40)'),
      layer: z.enum(['final', 'material', 'detail']).optional(),
      atlas: z.boolean().optional(),
      size: z.number().int().min(256).max(1600).optional().describe('Hedef genişlik px, varsayılan 1024'),
    },
    ({ target: t, layer, atlas, size }) => {
      const p = store.project;
      const maxW = size ?? 1024;
      if (atlas) {
        const at = buildAtlas(p);
        const s = Math.max(1, Math.min(8, Math.floor(maxW / Math.max(at.width, at.height))));
        const img = new Uint8Array(at.width * s * at.height * s * 4);
        for (let y = 0; y < at.height * s; y++)
          for (let x = 0; x < at.width * s; x++) {
            const si = (Math.floor(y / s) * at.width + Math.floor(x / s)) * 4;
            const di = (y * at.width * s + x) * 4;
            const a = at.rgba[si + 3];
            const checker = ((Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? 40 : 52);
            img[di] = a ? at.rgba[si] : checker;
            img[di + 1] = a ? at.rgba[si + 1] : checker;
            img[di + 2] = a ? at.rgba[si + 2] : checker;
            img[di + 3] = 255;
          }
        return {
          text: `Doku atlası ${at.width}x${at.height} (x${s}). Boş alan damalı.`,
          image: encodePng(at.width * s, at.height * s, img).toString('base64'),
        };
      }
      const cubes = (t ? selectCubes(p, t) : p.cubes).slice(0, 40);
      if (!cubes.length) throw new UserError('Gösterilecek küp yok.');
      const mode = layer ?? 'final';
      const composer = createComposer(p);
      const rgb = colorResolver(p);
      const nets = cubes.map((cube) => ({ cube, layout: netLayout(cube) }));
      const gap = 2;
      const maxNet = Math.max(...nets.map((n) => n.layout.width));
      let s = Math.max(2, Math.min(16, Math.floor(maxW / (maxNet + gap * 2))));
      // satırlara diz (texel birimi)
      const place = (scale: number) => {
        const rowLimit = Math.floor(maxW / scale);
        let x = gap;
        let y = gap;
        let rowH = 0;
        const pos: Array<{ x: number; y: number }> = [];
        for (const n of nets) {
          if (x + n.layout.width + gap > rowLimit && x > gap) {
            x = gap;
            y += rowH + gap;
            rowH = 0;
          }
          pos.push({ x, y });
          x += n.layout.width + gap;
          rowH = Math.max(rowH, n.layout.height);
        }
        const width = Math.max(...nets.map((n, i) => pos[i].x + n.layout.width)) + gap;
        return { pos, width, height: y + rowH + gap };
      };
      let lay = place(s);
      while (lay.height * s > 2048 && s > 2) lay = place(--s);
      const W = lay.width * s;
      const H = lay.height * s;
      const img = new Uint8Array(W * H * 4);
      for (let i = 0; i < W * H; i++) {
        img[i * 4] = img[i * 4 + 1] = img[i * 4 + 2] = 30;
        img[i * 4 + 3] = 255;
      }
      const put = (x: number, y: number, c: RGB) => {
        if (x < 0 || y < 0 || x >= W || y >= H) return;
        const i = (y * W + x) * 4;
        img[i] = c[0];
        img[i + 1] = c[1];
        img[i + 2] = c[2];
      };
      const lines: string[] = [];
      const composed: RGB[][][] = [];
      nets.forEach(({ cube, layout }, i) => {
        const o = lay.pos[i];
        for (const f of layout.faces) {
          const final = mode === 'final' ? composer.face(cube, f.face) : null;
          if (final) composed.push(final);
          const raw = mode === 'final' ? null : getLayer(cube, mode as Layer)?.[f.face];
          for (let r = 0; r < f.rows; r++)
            for (let c = 0; c < f.cols; c++) {
              let col: RGB;
              if (final) col = final[r][c];
              else {
                const name = raw?.[r]?.[c];
                col = name ? rgb(name) : (c + r) % 2 ? [58, 58, 64] : [72, 72, 78];
              }
              for (let yy = 0; yy < s; yy++)
                for (let xx = 0; xx < s; xx++) put((o.x + f.x + c) * s + xx, (o.y + f.y + r) * s + yy, col);
            }
          if (s >= 4) {
            // yüz sınırı çizgisi
            const x0 = (o.x + f.x) * s;
            const y0 = (o.y + f.y) * s;
            const x1 = x0 + f.cols * s - 1;
            const y1 = y0 + f.rows * s - 1;
            const line: RGB = [16, 16, 18];
            for (let x = x0; x <= x1; x++) {
              put(x, y0, line);
              put(x, y1, line);
            }
            for (let y = y0; y <= y1; y++) {
              put(x0, y, line);
              put(x1, y, line);
            }
          }
        }
        const sz = faceTexelSize(cube, 'north');
        lines.push(`${i + 1}. ${cube.id} ${cube.name} [${cube.bone ?? '-'}] ${sz[0]}x${sz[1]}x${faceTexelSize(cube, 'east')[0]} @ (${o.x},${o.y}) texel`);
      });
      return {
        text: [
          `view_texture ${mode}, x${s} büyütme, ${cubes.length} küp (soldan sağa, yukarıdan aşağı):`,
          ...lines,
          'Açılım: orta şerit north | west | south | east; up south\'un üstünde, down altında.',
          ...(composed.length ? [textureStats(composed)] : []),
        ].join('\n'),
        image: encodePng(W, H, img).toString('base64'),
      };
    },
    { readOnly: true },
  );
}
