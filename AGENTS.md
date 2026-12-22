# BARM3 — ajan talimatları

Bu dosya Claude Code dışındaki ajanlar içindir (Antigravity/Gemini, Codex...). Claude Code CLAUDE.md'yi okur.

## Kodu değiştirirken

Geliştirici notları CLAUDE.md'dedir; Antigravity aşağıdaki satırı dosyanın içeriğiyle değiştirir, diğer ajanlar CLAUDE.md'yi okusun.

@[Geliştirici notları](CLAUDE.md)

## barm3 araçlarına erişim

- barm3 araçlarını MCP üzerinden kullan. Proje düzeyindeki yapılandırma repoda hazır: `.agents/mcp_config.json` (repo kökünden `node scripts/barm3-mcp.mjs`). Araçlar görünmüyorsa MCP sunucu durumuna/loglarına bak, sunucuyu yeniden başlat; göreli yol çözülmüyorsa yapılandırmayı repo kökünün tam yoluyla düzelt (bu düzeltmeyi commit'leme) ve kullanıcıya sohbeti yeniden başlatmasını söyle.
- Yalnız MCP hiçbir şekilde çalışmazsa, kullanıcıya bildirip aynı araçları `scripts/barm3-run.mjs` ile çağır: adımları `[["araç_adı", {parametreler}], ...]` biçiminde bir JSON dosyasına yaz, `node scripts/barm3-run.mjs adimlar.json` çalıştır. Her çalıştırma yeni bir sunucu başlatır; model otomatik kaydedildiği için sonraki dosyaya `["open_project", {"name": "..."}]` ile başla. `render_view` ve `view_texture` görüntüleri `workspace/renders/` altına PNG olarak yazılır, yolları çıktıda `[görüntü]` satırındadır; görüntüyü açıp bak. Hata alan adımda durur (çıkış kodu 1).
- Önce `npm install` ve `npm run build`. Render için Chromium gerekir (sistemdeki /usr/bin/chromium vb. otomatik bulunur); bulunamazsa `npx playwright-core install chromium` ya da `BARM3_CHROMIUM=/yol/chrome`.

## barm3 MCP araçlarıyla model yaparken

Aşağıdaki metin sunucunun bağlanan modele gönderdiği talimatın birebir kopyasıdır (packages/server/src/server.ts, INSTRUCTIONS). Biri değişirse diğeri de güncellenmeli; test denetler.

BARM3: Minecraft (Java 1.21.4+) için Blockbench benzeri küp modelleme. Sen modelleri bu tool'larla kurarsın, kullanıcı tarayıcıda canlı izler.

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
Toplu çalış: tek çağrıda çok sayıda küp/hücre gönder.
