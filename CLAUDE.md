# BARM3 — geliştirici notları

- Monorepo (npm workspaces): `packages/shared` → `packages/server` → `packages/web`. Derleme sırası önemli: `npm run build`.
- Test: `npm test` (server, `node:test` + tsx). Tip denetimi: `npm run typecheck`.
- MCP sunucusu stdout'u protokol için kullanır; log'lar sadece `console.error` ile. Sunucu `scripts/barm3-mcp.mjs` ile başlar (gerekirse kurar/derler); çalışan sunucu başladığı andaki kodu kullanır, yeni araçlar için yeniden bağlanmak gerekir.
- Tüm model değişiklikleri `ProjectStore.mutate` üzerinden geçer (geçmiş, format doğrulama, otomatik kayıt, izleyiciye yayın).
- Koordinat/UV kuralları Blockbench ile aynı tutulmalı; GeckoLib dışa aktarımı Blockbench'in Bedrock codec'iyle (X çevirme) birebir eşleşir.
- Yüz pikselleri `shared/faces.ts` içindeki `FACE_CORNERS` yönündedir; UV dizisinde `[u1,v1]` yüzün sol-üst köşesidir (box UV'de up/down çevrilmiş, Blockbench ile aynı). Atlas (`texture/atlas.ts`) ve izleyici (`web/src/scene.ts`) aynı kuralı kullanır.
- Animasyon değerleri model koordinat kuralında tutulur; `toBedrockValue` dışa aktarımda çevirir (Blockbench'te ölçüldü). Easing, kareye GİREN geçişe uygulanır (GeckoLib `BakedAnimationsAdapter`); JSON zaman anahtarları her zaman ondalıklı yazılır çünkü GeckoLib kareleri dosya sırasıyla okur.
- Tool açıklamaları Claude için yazılır: kısa, yön kurallarını açıkça söyleyen, toplu işlemi teşvik eden.
- Sunucu talimatı `server/src/server.ts` (`INSTRUCTIONS`) içindedir; `AGENTS.md` (diğer ajanlar, ör. Antigravity) onun birebir kopyasını taşır, biri değişirse diğeri de (test denetler).
- `tools/list` şemaları `tools/portable-schema.ts` ile Gemini'nin kabul ettiği alt kümeye indirilir (tuple, `type` dizisi, `exclusiveMinimum`, `additionalProperties` yok); doğrulama yine zod ile. Yeni zod yapıları eklerken `schema.test.ts` geçmeli.
- Doku katmanları: düz renk → `material` (desen) → `paint` (detay) → gölge; birleştirme tek yerde: `texture/compose.ts` (atlas ve view_texture kullanır). 3B desenler `texture/patterns.ts`'te yüzeyin yarım birim içini örnekler (köşe sürekliliği); ortam gölgesi `texture/shading.ts`'te geometri anahtarıyla önbelleklenir.
- Gölge rampa üyesi piksellerde rampada adım atar (`shadeStep`), RGB çarpmaz; 6+ tonlu rampada [0..1] derz, [2..] taş ve gölge bu sınırı aşmaz (taş rampasına [2] olarak ayrı bir gölge tonu koy, yoksa gölgede taş içi tonlar birleşir); `glow*`/`emissive*` rampalar gölgelenmez. Palet küçük kalmalı.
- `cobble` ayrık kurallarla boyar (`patterns.ts`): komşu taş farklıysa 1 px derz, kenar gölgesi yalnız dikey eksende (yan kenar şeridi dikey tuğla çizgisi yapıyordu). Komşuya adım `SurfaceSample.step` ile küp kenarında köşeden döner (küp dışına bakmak çift derz yapıyordu). Çatlak yolları (`glow.paths`) taşları yola göre iki yakaya ayırır, yalnız yakaları ayıran derzler kızar. Doku değişikliğini `view_texture` ölçüm satırıyla (`texture/stats.ts`) doğrula.
- Çalışan MCP istemcisinin şeması eski kalırsa yeni parametreler metin olarak gelir; yeni parametreleri denemek için kendi istemcisiyle sunucu başlatan bir betik kullan (ör. `generate_steps.py` çıktısını MCP SDK istemcisiyle çalıştırmak).
