import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import path from 'node:path';
import { z } from 'zod';
import { FACES, faceTexelSize, FORMATS, normalizeHex, PROJECT_TYPES, resolveColor, type ProjectType } from '@barm3/shared';
import { exportProject, type ExportFormat } from '../export/index.js';
import { modelBounds } from '../inspect/bounds.js';
import { UserError, fmt, validateProject } from '../store.js';
import { defineTool, modelSummary, type ToolContext } from './common.js';

const CONVENTIONS: Record<ProjectType, string> = {
  geckolib_entity:
    'Ayaklar y=0 düzleminde, gövde x=0/z=0 etrafında ortalanır. Ön yüz north (-Z). Canlının sağı -X. 16 birim = 1 blok (oyuncu ~32 birim). Küpler kemiklere aittir; varsayılan kemik "root".',
  geckolib_item:
    'Eşya genelde 0..16 küpünde tasarlanır (elde tutma display ayarları sonra). Ön yüz north (-Z). Küpler kemiklere aittir; varsayılan kemik "root".',
  java_block: 'Tam blok [0,0,0]→[16,16,16]. Koordinatlar -16..32 arasında kalmalı. Küp dönüşü tek eksen, 22.5° adım. Kemikler sadece klasördür.',
  java_item:
    'Eşya [0,0,0]→[16,16,16] alanında tasarlanır (vanilla blok display ayarları uygulanır). Koordinatlar -16..32. Küp dönüşü tek eksen, 22.5° adım.',
};

export function registerProjectTools(server: McpServer, ctx: ToolContext) {
  const { store, bridge } = ctx;

  defineTool(
    server,
    ctx,
    'new_model',
    'Yeni model projesi oluşturur ve açar (öncekini otomatik kaydeder). Türü sonradan değiştirilemez; format kurallarını belirler.',
    {
      name: z.string().regex(/^[a-z0-9_]+$/, 'Minecraft kaynak adı: küçük harf, rakam, _').describe('Dosya/kaynak adı, ör. "goblin"'),
      type: z.enum(PROJECT_TYPES).describe('geckolib_entity | geckolib_item | java_block | java_item'),
      namespace: z.string().regex(/^[a-z0-9_.-]+$/).optional().describe('Mod id (varsayılan "barm3")'),
    },
    ({ name, type, namespace }) => {
      store.create(name, type, namespace ?? 'barm3');
      return {
        text: `"${name}" oluşturuldu (${FORMATS[type].label}, namespace ${namespace ?? 'barm3'}).\nKurallar: ${CONVENTIONS[type]}\nİzleyici: ${bridge.url}`,
      };
    },
  );

  defineTool(server, ctx, 'list_projects', 'Kayıtlı projeleri listeler.', {}, async () => {
    const list = await store.listProjects();
    const current = store.hasProject ? store.project.name : null;
    return { text: list.length ? list.map((n) => (n === current ? `* ${n} (açık)` : `  ${n}`)).join('\n') : 'Kayıtlı proje yok.' };
  }, { readOnly: true, logActivity: false });

  defineTool(
    server,
    ctx,
    'open_project',
    'Kayıtlı bir projeyi açar (açık olan otomatik kaydedilir).',
    { name: z.string() },
    async ({ name }) => {
      const p = await store.open(name);
      return { text: `${modelSummary(p)}\nTür: ${FORMATS[p.type].label}\nKurallar: ${CONVENTIONS[p.type]}` };
    },
  );

  defineTool(
    server,
    ctx,
    'get_model_info',
    'Açık modelin özeti: tür, kemik ağacı (küp sayıları, pivotlar), kullanılan renkler, sınırlar, geçmiş ve izleyici adresi.',
    {},
    () => {
      const p = store.project;
      const lines = [modelSummary(p), `Tür: ${FORMATS[p.type].label} | namespace: ${p.namespace}`, `Kurallar: ${CONVENTIONS[p.type]}`];
      const tree = (parent: string | null, depth: number) => {
        for (const b of p.bones.filter((x) => x.parent === parent)) {
          const n = p.cubes.filter((c) => c.bone === b.name).length;
          const bb = modelBounds(p, new Set(p.cubes.filter((c) => c.bone === b.name).map((c) => c.id)));
          lines.push(
            `${'  '.repeat(depth)}- ${b.name}: pivot ${fmt(b.pivot)}${b.rotation.some((v) => v) ? ` rot ${fmt(b.rotation)}` : ''}, ${n} küp${bb ? ` ${fmt(bb.from)}→${fmt(bb.to)}` : ''}`,
          );
          tree(b.name, depth + 1);
        }
      };
      if (p.bones.length) {
        lines.push('Kemikler:');
        tree(null, 1);
      }
      const loose = p.cubes.filter((c) => !c.bone).length;
      if (loose) lines.push(`Kemiksiz küp: ${loose}`);
      const used = new Map<string, number>();
      for (const c of p.cubes) {
        used.set(c.color, (used.get(c.color) ?? 0) + 1);
        for (const fc of Object.values(c.faceColors ?? {})) if (fc) used.set(fc, used.get(fc) ?? 0);
      }
      lines.push(`Kullanılan renkler: ${[...used].map(([c, n]) => `${c}(${resolveColor(p.palette, c)})×${n}`).join(', ') || '-'}`);
      lines.push(`Palet: ${Object.keys(p.palette).join(', ')}`);
      const painted = p.cubes.reduce((n, c) => n + Object.keys(c.paint ?? {}).length, 0);
      const mat = p.cubes.reduce((n, c) => n + Object.keys(c.material ?? {}).length, 0);
      if (painted || mat) lines.push(`Boyalı yüz: malzeme ${mat}, detay ${painted}`);
      if (mat || painted) {
        const bare: string[] = [];
        for (const c of p.cubes)
          for (const f of FACES) {
            const [cols, rows] = faceTexelSize(c, f);
            if (cols && rows && !c.material?.[f] && !c.paint?.[f]) bare.push(`${c.id}.${f}`);
          }
        if (bare.length) lines.push(`Boyanmamış yüzler (${bare.length}): ${bare.slice(0, 30).join(', ')}${bare.length > 30 ? ' …' : ''}`);
      }
      if (p.ramps) lines.push(`Rampalar: ${Object.entries(p.ramps).map(([n, r]) => `${n}[${r.length}]`).join(', ')}`);
      if (p.shading) lines.push(`Gölge: ${p.shading.enabled ? `ao ${p.shading.ao}, light ${p.shading.light}, edges ${p.shading.edges}` : 'kapalı'}`);
      if (p.display) lines.push(`Display: ${Object.keys(p.display).join(', ')}`);
      if (p.animations?.length) lines.push(`Animasyonlar: ${p.animations.map((a) => `${a.name} (${a.length}s, ${a.loop})`).join(', ')}`);
      const h = store.historyInfo();
      lines.push(`Geçmiş: ${h.undo.length} geri alınabilir, ${h.redo.length} yinelenebilir`);
      const errors = validateProject(p);
      if (errors.length) lines.push(`Uyarılar:\n${errors.join('\n')}`);
      lines.push(`İzleyici: ${bridge.url} (${bridge.viewerCount} açık sekme)`);
      return { text: lines.join('\n') };
    },
    { readOnly: true, logActivity: false },
  );

  defineTool(
    server,
    ctx,
    'define_colors',
    'Palete isimli renk ekler veya günceller. Aynı ismi kullanan küpler yeni rengi alır.',
    {
      colors: z
        .record(z.string().regex(/^[a-z][a-z0-9_]*$/, 'Renk adı: küçük harf, rakam, _'), z.string())
        .describe('{"goblin_skin": "#5a8f3c", ...}'),
    },
    ({ colors }) => {
      const entries = Object.entries(colors).map(([name, hex]) => {
        const n = normalizeHex(hex);
        if (!n) throw new UserError(`Geçersiz hex: ${name}=${hex}`);
        return [name, n] as const;
      });
      store.mutate('define_colors', (p) => {
        for (const [name, hex] of entries) p.palette[name] = hex;
      });
      return { text: `Palet güncellendi: ${entries.map(([n, h]) => `${n}=${h}`).join(', ')}` };
    },
  );

  defineTool(
    server,
    ctx,
    'undo',
    'Son değişiklikleri geri alır.',
    { steps: z.number().int().min(1).max(50).optional() },
    ({ steps }) => {
      const labels = store.undo(steps ?? 1);
      return { text: labels.length ? `Geri alındı: ${labels.join(', ')}\n${modelSummary(store.project)}` : 'Geri alınacak bir şey yok.' };
    },
  );

  defineTool(
    server,
    ctx,
    'redo',
    'Geri alınanları yineler.',
    { steps: z.number().int().min(1).max(50).optional() },
    ({ steps }) => {
      const labels = store.redo(steps ?? 1);
      return { text: labels.length ? `Yinelendi: ${labels.join(', ')}\n${modelSummary(store.project)}` : 'Yinelenecek bir şey yok.' };
    },
  );

  defineTool(
    server,
    ctx,
    'export_model',
    'Modeli dışa aktarır. "minecraft": türüne göre GeckoLib 5 (geo.json + animation.json + png + gerekirse item tanımı) veya Java (model json + png + item/blockstate). "bbmodel": Blockbench projesi. Dosyalar outDir altında assets/<namespace>/... yapısında yazılır.',
    {
      formats: z.array(z.enum(['minecraft', 'bbmodel'])).optional().describe('Varsayılan ikisi de'),
      outDir: z
        .string()
        .optional()
        .describe('Mutlak yol, ör. modun src/main/resources klasörü. Varsayılan: workspace/exports/<ad>'),
    },
    async ({ formats, outDir }) => {
      const p = store.project;
      if (!p.cubes.length) throw new UserError('Model boş.');
      const errors = validateProject(p);
      if (errors.length) throw new UserError(`Format hataları:\n${errors.join('\n')}`);
      const dir = outDir ? path.resolve(outDir) : path.join(store.exportsDir, p.name);
      const res = await exportProject(p, dir, (formats ?? ['minecraft', 'bbmodel']) as ExportFormat[]);
      await store.save();
      return { text: `Dışa aktarıldı (doku ${res.textureSize.join('x')}):\n${res.files.join('\n')}` };
    },
  );
}
