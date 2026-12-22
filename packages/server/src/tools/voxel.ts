import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { isRotated, type Cube, type Project, type Vec3 } from '@barm3/shared';
import { boxContains, boxesOverlap, normalizeBox, subtractBox } from '../geometry/boxes.js';
import { boxCells, cylinderCells, layerCells, lineCells, sphereCells, isVoxelCompatible, type Cell } from '../geometry/voxels.js';
import { inheritPaint } from '../texture/paint.js';
import { applyCells, checkColor, getBone, newCubeId, resolveBone, UserError, voxelEdit } from '../store.js';
import { axis, colorRef, defineTool, idList, intVec3, modelSummary, vec3, voxelMode, type ToolContext } from './common.js';

const VOXEL_NOTE =
  'Voxel araçları birim hücrelerle çalışır; hücre (x,y,z) [x,x+1) aralığını kaplar. Sonuç, aynı kemikteki diğer voxel küpleriyle otomatik olarak büyük küplere birleştirilir (elle eklenen küplere dokunulmaz).';

function runVoxelOp(
  ctx: ToolContext,
  label: string,
  boneArg: string | undefined,
  fn: (p: Project, apply: (cells: Cell[], color: string | null) => void) => void,
  mode: 'overwrite' | 'empty_only' | 'existing_only' = 'overwrite',
) {
  const res = ctx.store.mutate(
    label,
    (p) => {
      const bone = resolveBone(p, boneArg);
      let touched = 0;
      const lo: Vec3 = [Infinity, Infinity, Infinity];
      const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
      const r = voxelEdit(p, bone, (grid) =>
        fn(p, (cells, color) => {
          if (color !== null) checkColor(p, color);
          touched += cells.length;
          for (const c of cells)
            for (let i = 0; i < 3; i++) {
              lo[i] = Math.min(lo[i], c[i]);
              hi[i] = Math.max(hi[i], c[i] + 1);
            }
          applyCells(grid, cells, color, mode);
        }),
      );
      // Birleştirme tüm kemiğin küplerini yeniden üretir; vurgu için sadece işlenen bölgeye değenleri al.
      const region = { from: lo, to: hi };
      const changed = touched ? p.cubes.filter((c) => r.added.includes(c.id) && boxesOverlap(normalizeBox(c.from, c.to), region)).map((c) => c.id) : [];
      return { ...r, bone, touched, changed };
    },
    (r) => r.changed,
  );
  return {
    text:
      `${label}: ${res.touched} hücre işlendi → kemik ${res.bone ?? '(yok)'} artık ${res.voxelCount} voxel / ${res.added.length} birleşik küp\n` +
      modelSummary(ctx.store.project),
    changed: res.changed,
  };
}

export function registerVoxelTools(server: McpServer, ctx: ToolContext) {
  const { store } = ctx;

  defineTool(
    server,
    ctx,
    'fill_box',
    `Kutu bölgesini voxel ile doldurur. from/to köşe koordinatıdır: [0,0,0]→[2,1,1] iki hücre doldurur, [0,0,0]→[16,16,16] tam bir blok. style: solid | hollow (kabuk) | frame (sadece kenarlar). ${VOXEL_NOTE}`,
    {
      from: intVec3,
      to: intVec3,
      color: colorRef,
      style: z.enum(['solid', 'hollow', 'frame']).optional(),
      bone: z.string().optional(),
      mode: voxelMode,
    },
    ({ from, to, color, style, bone, mode }) =>
      runVoxelOp(ctx, 'fill_box', bone, (_p, apply) => apply(boxCells(from, to, style ?? 'solid'), color), mode),
  );

  defineTool(
    server,
    ctx,
    'draw_layer',
    [
      'Tek bir katmanı ASCII ızgarayla çizer. En detaylı ve en hızlı çizim yolu.',
      '- axis "y" (yatay katman, y=index): satırlar +z yönünde ilerler (ilk satır = start[1] z\'si, kuzey üstte), karakterler +x yönünde (start[0]\'dan).',
      '- axis "z" (dikey, z=index): satırlar yukarıdan aşağı (ilk satır y=start[1]), karakterler +x yönünde (start[0]\'dan). Not: önden (north) bakışta +x solda görünür.',
      '- axis "x" (dikey, x=index): satırlar yukarıdan aşağı (ilk satır y=start[1]), karakterler +z yönünde (start[0]\'dan).',
      'legend: karakter → renk; değer null ise o hücre silinir. Lejantta olmayan "." ve boşluk atlanır.',
      'get_slice çıktısıyla aynı yön kuralları kullanılır.',
      VOXEL_NOTE,
    ].join('\n'),
    {
      axis,
      index: z.number().int(),
      start: z.tuple([z.number().int(), z.number().int()]).describe('[sütun başlangıcı, satır başlangıcı] — yukarıdaki kurallara göre'),
      rows: z.array(z.string()).min(1).max(256),
      legend: z.record(z.string().length(1), z.string().nullable()),
      bone: z.string().optional(),
      mode: voxelMode,
    },
    ({ axis: ax, index, start, rows, legend, bone, mode }) => {
      const { cells, unknownChars } = layerCells(ax, index, start, rows, legend);
      const out = runVoxelOp(
        ctx,
        'draw_layer',
        bone,
        (_p, apply) => {
          const byColor = new Map<string | null, Cell[]>();
          for (const c of cells) {
            if (!byColor.has(c.color)) byColor.set(c.color, []);
            byColor.get(c.color)!.push(c.cell);
          }
          for (const [color, list] of byColor) apply(list, color);
        },
        mode,
      );
      if (unknownChars.length) out.text += `\nUyarı: lejantta olmayan karakterler atlandı: ${unknownChars.join(' ')}`;
      return out;
    },
  );

  defineTool(
    server,
    ctx,
    'draw_shape',
    [
      'Voxel şekil çizer:',
      '- sphere: center (köşe koordinatı; [0,8,0] hücreler arası), radius (sayı veya [rx,ry,rz] elipsoid)',
      '- cylinder: base (taban merkezi), radius, height, axis (varsayılan y). Negatif height ters yöne.',
      '- cone: cylinder gibi, tepede topRadius (varsayılan 0)',
      '- line: from → to hücreleri (iki uç dahil), thickness',
      'hollow: küre için kabuk, silindir/koni için boru (kapaksız); thickness kabuk kalınlığı.',
      VOXEL_NOTE,
    ].join('\n'),
    {
      shape: z.enum(['sphere', 'cylinder', 'cone', 'line']),
      color: colorRef.nullable().describe('null = şekil hacmini sil'),
      center: vec3.optional(),
      radius: z.union([z.number().positive(), vec3]).optional(),
      base: vec3.optional(),
      height: z.number().optional(),
      axis: axis.optional(),
      topRadius: z.number().min(0).optional(),
      from: intVec3.optional(),
      to: intVec3.optional(),
      thickness: z.number().int().min(1).optional(),
      hollow: z.boolean().optional(),
      bone: z.string().optional(),
      mode: voxelMode,
    },
    (a) =>
      runVoxelOp(
        ctx,
        `draw_shape:${a.shape}`,
        a.bone,
        (_p, apply) => {
          const need = <T>(v: T | undefined, n: string): T => {
            if (v === undefined) throw new UserError(`${a.shape} için ${n} gerekli.`);
            return v;
          };
          let cells: Cell[];
          switch (a.shape) {
            case 'sphere':
              cells = sphereCells(need(a.center, 'center'), need(a.radius, 'radius'), !!a.hollow, a.thickness ?? 1);
              break;
            case 'cylinder':
            case 'cone': {
              const r = need(a.radius, 'radius');
              if (typeof r !== 'number') throw new UserError('Silindir/koni için radius sayı olmalı.');
              cells = cylinderCells(
                need(a.base, 'base'),
                r,
                need(a.height, 'height'),
                a.axis ?? 'y',
                !!a.hollow,
                a.thickness ?? 1,
                a.shape === 'cone' ? (a.topRadius ?? 0) : (a.topRadius ?? r),
              );
              break;
            }
            case 'line':
              cells = lineCells(need(a.from, 'from'), need(a.to, 'to'), a.thickness ?? 1);
              break;
          }
          if (!cells.length) throw new UserError('Şekil hiç hücre üretmedi (yarıçap çok küçük olabilir).');
          apply(cells, a.color);
        },
        a.mode,
      ),
  );

  defineTool(
    server,
    ctx,
    'place_voxels',
    `Tek tek hücre yerleştirir/siler (toplu). Biçim: [[x,y,z,"renk"], [x,y,z,null(=sil)], ...]. ${VOXEL_NOTE}`,
    {
      voxels: z.array(z.tuple([z.number().int(), z.number().int(), z.number().int(), z.string().nullable()])).min(1).max(20000),
      bone: z.string().optional(),
      mode: voxelMode,
    },
    ({ voxels, bone, mode }) =>
      runVoxelOp(
        ctx,
        'place_voxels',
        bone,
        (_p, apply) => {
          for (const [x, y, z, color] of voxels) apply([[x, y, z]], color);
        },
        mode,
      ),
  );

  defineTool(
    server,
    ctx,
    'erase_region',
    'Kutu bölgesini oyar: voxel küpleri hücre bazında silinir, elle eklenmiş dönmemiş küpler kesilerek parçalanır, dönmüş küpler sadece tamamen içerideyse silinir. bone verilirse sadece o kemik.',
    { from: vec3, to: vec3, bone: z.string().optional() },
    ({ from, to, bone }) => {
      const box = normalizeBox(from, to);
      const res = store.mutate(
        'erase_region',
        (p) => {
          if (bone) getBone(p, bone);
          const inScope = (c: Cube) => bone === undefined || c.bone === bone;
          // 1) voxel küpleri: etkilenen her kemikte ızgara üzerinden sil
          const voxelBones = new Set(
            p.cubes.filter((c) => c.voxel && inScope(c) && boxesOverlap(normalizeBox(c.from, c.to), box)).map((c) => c.bone),
          );
          const cells = boxCells(
            box.from.map(Math.floor) as Vec3,
            box.to.map(Math.ceil) as Vec3,
            'solid',
          );
          const added: string[] = [];
          for (const b of voxelBones) added.push(...voxelEdit(p, b, (grid) => applyCells(grid, cells, null, 'overwrite')).added);
          // 2) elle eklenmiş küpler
          let cut = 0;
          let deleted = 0;
          const skipped: string[] = [];
          const next: Cube[] = [];
          for (const c of p.cubes) {
            const cb = normalizeBox(c.from, c.to);
            if (c.voxel || !inScope(c) || !boxesOverlap(cb, box)) {
              next.push(c);
              continue;
            }
            if (isRotated(c.rotation) || c.inflate) {
              if (boxContains(box, cb)) deleted++;
              else {
                skipped.push(c.id);
                next.push(c);
              }
              continue;
            }
            const pieces = subtractBox(cb, box);
            if (!pieces.length) deleted++;
            else cut++;
            pieces.forEach((piece, i) => {
              const nc: Cube = { ...structuredClone(c), from: piece.from, to: piece.to };
              inheritPaint(c, nc);
              if (i > 0) nc.id = newCubeId(p);
              added.push(nc.id);
              next.push(nc);
            });
          }
          p.cubes = next;
          return { added, cut, deleted, skipped, voxelBones: voxelBones.size };
        },
        (r) => r.added,
      );
      let text = `erase_region ${JSON.stringify(box.from)}→${JSON.stringify(box.to)}: ${res.voxelBones} kemikte voxel silindi, ${res.cut} küp kesildi, ${res.deleted} küp silindi.`;
      if (res.skipped.length) text += `\nDönmüş/şişirilmiş olup kısmen kesişen küplere dokunulmadı: ${idList(res.skipped)}`;
      // Sadece oyulan bölgenin çevresindeki küpleri vurgula (birleştirme diğer id'leri de yeniler)
      const around = { from: box.from.map((v) => v - 1) as Vec3, to: box.to.map((v) => v + 1) as Vec3 };
      const changed = store.project.cubes.filter((c) => res.added.includes(c.id) && boxesOverlap(normalizeBox(c.from, c.to), around)).map((c) => c.id);
      return { text: `${text}\n${modelSummary(store.project)}`, changed };
    },
  );

  defineTool(
    server,
    ctx,
    'optimize',
    'Kemik(ler)deki voxel küplerini yeniden birleştirerek küp sayısını azaltır. includeManual=true ise tamsayı, dönmemiş, tek renkli elle eklenmiş küpler de birleştirmeye dahil edilir.',
    { bone: z.string().optional().describe('Verilmezse tüm kemikler'), includeManual: z.boolean().optional() },
    ({ bone, includeManual }) => {
      const before = store.project.cubes.length;
      store.mutate('optimize', (p) => {
        if (bone) getBone(p, bone);
        if (includeManual) for (const c of p.cubes) if ((bone === undefined || c.bone === bone) && isVoxelCompatible(c)) c.voxel = true;
        const bones = bone !== undefined ? [bone] : [...new Set(p.cubes.filter((c) => c.voxel).map((c) => c.bone))];
        for (const b of bones) voxelEdit(p, b, () => {});
      });
      return { text: `optimize: ${before} → ${store.project.cubes.length} küp.\n${modelSummary(store.project)}` };
    },
  );
}
