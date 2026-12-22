import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { servePortableToolList, type ToolContext } from './tools/common.js';
import { registerProjectTools } from './tools/project.js';
import { registerModelingTools } from './tools/modeling.js';
import { registerVoxelTools } from './tools/voxel.js';
import { registerInspectTools } from './tools/inspect.js';
import { registerTextureTools } from './tools/texture.js';
import { registerAnimationTools } from './tools/animation.js';
import { registerMaterialTools } from './tools/material.js';

/** Bağlanan modele gönderilen talimat. AGENTS.md'de birebir kopyası var (test denetler). */
export const INSTRUCTIONS = `BARM3: Minecraft (Java 1.21.4+) için Blockbench benzeri küp modelleme. Sen modelleri bu tool'larla kurarsın, kullanıcı tarayıcıda canlı izler.

Koordinatlar (Blockbench ile aynı): 1 birim = 1 piksel = 1/16 blok, Y yukarı. Ön yüz north = -Z; east = +X. Küpler köşe koordinatlarıyla (from/to) tanımlanır.
Proje türleri: geckolib_entity, geckolib_item (GeckoLib 5, box UV, kemikler animasyon için), java_block, java_item (vanilla model JSON).
Renkler: palet adları (get_model_info listeler) veya #rrggbb; define_colors ile kendi adlarını tanımla. Doku ve UV dışa aktarımda otomatik üretilir.

Önerilen akış:
1. new_model → create_bone ile iskelet (pivotlar eklem noktalarında: boyun, omuz, kalça).
2. Hacimler için add_cubes (kafa, gövde, uzuvlar); organik şekiller için draw_shape, fill_box, draw_layer, place_voxels.
3. Yüzey GEOMETRİ DEĞİL DOKU ile (küp sayısı düşük kalır; bir canlı için ~20-80 küp ideal). Doku iş akışı:
   a) define_ramp ile rampalar (malzeme için koyudan açığa ~5 ton, parlayan şeyler için sıcak rampa).
   b) texture_pattern ile malzeme katmanı (cobble/bricks/planks/speckle; 3B olduğu için köşelerden kesintisiz geçer; glow ile kızgın çatlaklar).
   c) set_shading ile otomatik gölge (ortam gölgesi, ışık, kenar vurgusu).
   d) Detay katmanına karakter: paint_face (tek yüz), paint_net (küpün tüm yüzleri), paint_stroke (3B yol boyunca, yüzler ve küpler arası).
   e) view_texture ile YAKINDAN kontrol et; render_view focus ile yakın çekim. get_model_info boyanmamış yüzleri listeler.
   Vurgu noktası planla: dikkat çekecek yerler (yüz, sırt) en çok detayı alsın, gerisi sade kalsın.
4. Simetri için transform op=mirror (ör. sol kol → sağ kol, toBone ile); boya da aynalanır.
5. Sık sık render_view (overview) ve get_slice / get_face ile kontrol et; hatada undo.
6. Eşyalarda set_display. Canlılarda animasyon: create_animation → add_wave (döngüler) / set_keyframes → render_view animation+frames ile kontrol.
7. Sonunda export_model.
Toplu çalış: tek çağrıda çok sayıda küp/hücre gönder.`;

/** Tüm araçları kayıtlı MCP sunucusu (henüz bir transport'a bağlanmamış). */
export function createMcpServer(ctx: ToolContext): McpServer {
  const server = new McpServer({ name: 'barm3', version: '0.1.0' }, { instructions: INSTRUCTIONS });
  registerProjectTools(server, ctx);
  registerModelingTools(server, ctx);
  registerVoxelTools(server, ctx);
  registerInspectTools(server, ctx);
  registerTextureTools(server, ctx);
  registerAnimationTools(server, ctx);
  registerMaterialTools(server, ctx);
  servePortableToolList(server);
  return server;
}
