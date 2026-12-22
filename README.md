# BARM3

Yapay zekâ ajanlarının **MCP** üzerinden kullandığı, Blockbench benzeri bir **Minecraft model editörü**. Ajan modeli tool çağrılarıyla kurar, sen tarayıcıda canlı izlersin. Tek bir modele bağlı değildir: Claude, Gemini (Antigravity), Codex ya da yerel (stdio) MCP sunucusu çalıştırabilen başka bir ajan kullanabilir. Çıktılar doğrudan moduna kopyalanabilir:

- **GeckoLib 5** canlı ve eşya modelleri (`.geo.json`, `.animation.json`, doku, 1.21.4+ item tanımı)
- **Java blok/eşya** modelleri (vanilla model JSON, blockstate, `items/` tanımı)
- **Blockbench projesi** (`.bbmodel`): istediğin an Blockbench'te açıp elle düzenleyebilirsin

```
Ajan ──MCP (stdio)──▶ Node sunucu ──WebSocket──▶ Tarayıcı (Three.js izleyici)
                       (modelin asıl kopyası)  ◀── ekran görüntüsü (render_view)
```

## Kurulum

Node.js 20.19+ gerekir. İlk seferde bağımlılıkları kurup derlemen önerilir (başlatıcı bunu kendisi de yapar, ama ilk kurulum ajanın bağlantı zaman aşımından uzun sürebilir):

```bash
git clone https://github.com/baranyildizhan/BARM3-Public.git
```

```bash
cd BARM3-Public
```

```bash
npm install
```

```bash
npm run build
```

Sunucu her zaman **`scripts/barm3-mcp.mjs`** başlatıcısıyla çalıştırılır. Başlatıcı `node_modules` yoksa `npm install` çalıştırır, kaynak kod `dist/`'ten yeniyse (ör. `git pull` sonrası) yeniden derler, sonra sunucuyu başlatır. Kurulum çıktısı stderr'e gider, MCP iletişimini bozmaz.

### Ajanını bağlama

| Ajan | Yapılandırma |
|---|---|
| Claude Code | Repodaki `.mcp.json`, ek ayar gerekmez |
| Claude Desktop | `claude_desktop_config.json` |
| Antigravity (Gemini) | Repodaki `.agents/mcp_config.json` |
| Codex ve diğer MCP istemcileri | İstemcinin kendi MCP ayarı, aşağıda |

Çalışan sunucu, başladığı andaki kodu kullanır. Kodu güncelledikten sonra sunucuyu ajanından yeniden bağla ya da oturumu yeniden başlat; yeni araçlar ancak böyle görünür.

### Claude Code'a bağlama

Repo kökündeki `.mcp.json` sunucuyu tanımlar. Claude Code'u bu klasörde açman yeterli (ilk açılışta sunucuyu onaylaman istenir). Elle eklemek istersen:

```bash
claude mcp add barm3 -- node /TAM/YOL/BARM3-Public/scripts/barm3-mcp.mjs
```

Kod güncellemesinden sonra `/mcp` ile barm3'ü yeniden bağla.

### Claude Desktop'a bağlama

`claude_desktop_config.json` içine (Settings → Developer → Edit Config):

```json
{
  "mcpServers": {
    "barm3": { "command": "node", "args": ["/TAM/YOL/BARM3-Public/scripts/barm3-mcp.mjs"] }
  }
}
```

Windows'ta yolda `/` kullan ya da `\\` yaz. Değişiklikten sonra Claude Desktop'ı tamamen kapatıp aç.

### Antigravity (Gemini) ile kullanma

Antigravity `.mcp.json` dosyasını okumaz; kendi `mcp_config.json` dosyasını kullanır. Repoda proje düzeyinde bir tane hazır: `.agents/mcp_config.json`. Repo kökünden göreli yolla başlatır, bu yüzden uzak ortamlarda (repo her seferinde yeniden klonlanır) da ek ayar gerekmez. Yapılandırma oturum açılırken okunur: dosya sonradan geldiyse sohbeti yeniden başlat ya da ajan paneli → `…` → MCP Servers → Manage MCP Servers'tan sunucuyu yeniden başlat.

Sunucu başlamazsa (göreli yolun çözüldüğü klasör belgelenmemiş) genel yapılandırmaya (`~/.gemini/config/mcp_config.json`, View raw config) tam yolla ekle:

```json
{
  "mcpServers": {
    "barm3": { "command": "node", "args": ["/TAM/YOL/BARM3-Public/scripts/barm3-mcp.mjs"] }
  }
}
```

- `node` bulunamazsa (ör. macOS + nvm) `command` alanına `which node` çıktısını yaz.
- Render için Chromium `playwright-core` ile, kurulu Chrome/Edge ile ya da sistemdeki `/usr/bin/chromium` gibi yollardan otomatik bulunur; olmazsa `BARM3_CHROMIUM` (yapılandırmada `"env"` alanıyla verilebilir).
- Antigravity `CLAUDE.md`'yi okumaz; repo kökündeki `AGENTS.md` onu içeri alır ve sunucunun modelleme talimatını da içerir.
- Araç şemaları Gemini'nin kabul ettiği sade JSON Schema alt kümesinde yayınlanır (`packages/server/src/tools/portable-schema.ts`).
- Antigravity MCP araçları için varsayılan olarak her çağrıda onay ister; uzun çalışmalarda `mcp(barm3/*)` için izin kuralı tanımla.
- MCP bağlantısı kurulamayan ortamlarda (ör. uzak ajanlar) araçlar betikle de çağrılabilir: `node scripts/barm3-run.mjs adimlar.json` (`[["araç", {...}], ...]`; görüntüler `workspace/renders/`'a yazılır).

### Codex ve diğer MCP istemcileri

BARM3 standart bir stdio MCP sunucusudur. İstemcinin MCP ayarına komut olarak `node`, argüman olarak başlatıcının tam yolunu ver. Codex için:

```bash
codex mcp add barm3 -- node /TAM/YOL/BARM3-Public/scripts/barm3-mcp.mjs
```

`mcpServers` biçimini kullanan istemcilerde yukarıdaki Claude Desktop yapılandırması aynen geçerlidir. Sunucu modelleme talimatını bağlantı sırasında kendisi gönderir; aynı metin `AGENTS.md`'de de bulunur.

### Birden fazla ajan

İki ajanı aynı anda açarsan iki ayrı sunucu çalışır (3577 ve 3578) ve ikisi aynı `workspace/projects/` klasörüne kaydeder: aynı projeyi iki yerde birden düzenleme.

### Claude Code bulut oturumları

Her bulut oturumu repoyu sıfırdan klonlar. Ortam ayarlarındaki **Setup script** alanına şunu eklersen kurulum oturum başlamadan yapılır:

```bash
for d in /home/user/BARM3-Public "$PWD"; do
  if [ -f "$d/packages/server/package.json" ]; then
    cd "$d" && npm install && npm run build
    break
  fi
done
```

### İzleme

Sunucu başlayınca izleyici **http://localhost:3577/** adresinde açılır (port doluysa sonraki boş port kullanılır; `get_model_info` gerçek adresi söyler). Ajanın her adımı sağ panelde listelenir, değişen küpler turuncu ile vurgulanır.

Tarayıcı açık değilken bile ajan `render_view` ile ekran görüntüsü alabilir. Bunun için sunucu görünmez bir Chromium başlatır (`playwright-core`). Bilgisayarında Chrome/Edge kuruluysa otomatik bulunur. Bulunamazsa ya izleyiciyi açık tut ya da `BARM3_CHROMIUM` ile tarayıcı yolunu ver.

### Ortam değişkenleri

| Değişken | Varsayılan | Açıklama |
|---|---|---|
| `BARM3_PORT` | `3577` | İzleyici portu |
| `BARM3_WORKSPACE` | `<repo>/workspace` | Projeler (`projects/`) ve dışa aktarımlar (`exports/`) |
| `BARM3_CHROMIUM` | – | Headless render için Chrome/Chromium yolu |

Projeler her değişiklikte `workspace/projects/<ad>.barm3.json` dosyasına otomatik kaydedilir.

## Koordinatlar ve kurallar

Blockbench ile birebir aynıdır:

- **1 birim = 1 piksel = 1/16 blok.** Tam blok `[0,0,0] → [16,16,16]`. Oyuncu ~32 birim boyunda.
- **Y yukarı. Ön yüz north = -Z, east = +X.** Canlının sağ tarafı -X'tir.
- Küpler köşe koordinatlarıyla (`from`/`to`) tanımlanır. Voxel hücresi `(x,y,z)`, `[x,x+1)` aralığını kaplar.
- Doku yoğunluğu birim başına 1 texel'dir (vanilla ile aynı). Doku ve UV'ler otomatik üretilir; izleyici dışa aktarılacak atlası birebir gösterir.

| Proje türü | UV | Kurallar |
|---|---|---|
| `geckolib_entity` | box UV | Küpler kemiklere aittir (varsayılan `root`). Dönüşler serbest. |
| `geckolib_item` | box UV | Aynı kurallar; item tanımı `geckolib:geckolib` özel modeli olarak yazılır. |
| `java_block` | yüz başına | Koordinatlar -16..32 arasında. Dönüş tek eksende, 22.5° adımlarla. Kare doku. |
| `java_item` | yüz başına | Aynı kurallar; vanilla blok görüntüleme (`display`) ayarları eklenir. |

Kural ihlallerinde değişiklik geri alınır ve ajan açıklayıcı bir hata alır.

## Tool'lar

| Grup | Tool | Ne yapar |
|---|---|---|
| Proje | `new_model`, `open_project`, `list_projects`, `get_model_info`, `define_colors` | Proje yaşam döngüsü, kemik ağacı özeti, isimli palet |
| Kemikler | `create_bone`, `edit_bone`, `delete_bone` | GeckoLib kemikleri (Blockbench grupları), pivot ve dönüş |
| Küpler | `add_cubes`, `edit_cubes`, `delete_cubes` | Serbest boyutlu, dönebilen, şişirilebilen küpler (toplu), yüz bazında renk |
| Voxel | `fill_box`, `draw_layer`, `draw_shape`, `place_voxels`, `erase_region`, `optimize` | Hücre bazlı çizim. Sonuç otomatik olarak büyük küplere birleştirilir (greedy meshing). |
| Malzeme | `define_ramp`, `texture_pattern`, `texture_noise`, `set_shading` | Renk rampaları; 3B parke taşı / tuğla / tahta / benek (köşelerden kesintisiz, kızgın çatlaklı); otomatik gölge |
| Detay | `paint_face`, `paint_net`, `paint_stroke`, `clear_paint` | Tek yüze ASCII desen; küpün tüm yüzlerine tek açılım ızgarası; model üzerinde 3B fırça |
| Doku kontrolü | `view_texture`, `get_face` | Küplerin açılımları büyütülmüş (PNG) ya da atlas; tek yüz ASCII |
| Eşya | `set_display` | Elde / envanterde / yerde görünüm (Blockbench "Display") |
| Animasyon | `create_animation`, `edit_animation`, `delete_animation`, `set_keyframes`, `add_wave`, `clear_keyframes`, `get_animation` | GeckoLib animasyonları: anahtar kareler, easing, sinüs dalgasıyla döngüler |
| Dönüşüm | `transform` | `move`, `copy`, `mirror` (sol kol → sağ kol), `rotate` (90° adımlar). Boya da birlikte aynalanır/döner. |
| Görme | `render_view`, `get_slice`, `list_cubes` | PNG görüntü (overview: ön/yan/üst/izometrik, `edges:false` ile oyundaki görünüm, `focus` ile yakın çekim, `animation`+`time` ile poz, `frames` ile film şeridi), ASCII kesit, küp listesi |
| Geçmiş | `undo`, `redo` | 200 adımlık geçmiş |
| Çıktı | `export_model` | `minecraft` ve/veya `bbmodel`; `outDir` olarak modun `src/main/resources` klasörü verilebilir |

Ortak **seçici** (`target`): `{ ids, bone, boneTree, color, box, boxMode, all }`. Verilen alanlar AND ile birleşir.

`draw_layer` örneği (önden bakılan bir katman, z = -5):

```json
{ "axis": "z", "index": -5, "start": [-3, 23],
  "rows": ["ww..ww",
           "ek..ke"],
  "legend": { "w": "white", "e": "eye", "k": "black" } }
```

`get_slice` aynı yön kurallarıyla ASCII kesit döndürür; çıktıdaki lejant doğrudan `draw_layer`'a verilebilir.

### Doku

Yüzey detayları geometriyle değil dokuyla yapılır; böylece küp sayısı düşük kalır (aynı ametist golemi voxel detaylarla 738 küp, dokuyla 40 küp tuttu). Doku katmanlardan oluşur ve dışa aktarımda tek PNG'ye birleştirilir:

1. **Düz renk:** küpün `color` / `faces` rengi.
2. **Malzeme katmanı:** `texture_pattern` ve `texture_noise`. Desen modelin **3B koordinatlarında** hesaplanır (her yüz pikseli en dış voxel katmanının merkezini örnekler). Bu yüzden köşelerden ve komşu küpler arasından kesintisiz geçer. `cobble` bükülmüş 3B Voronoi hücrelerinden yuvarlak taşlar üretir ve her pikseli sürekli eşiklerle değil, komşu piksellere bakan ayrık pixel-art kurallarıyla boyar: iki taş arasında tam 1 px derz (üç taşın birleştiği köşelerde ve kümelerde en koyu ton, gerisi bir ton açık); ışık yukarıdan geldiği için taşın üst kenar sırası bir ton açık (büyük taşların ışık köşesi iki ton), alt derzin hemen üstü bir ton koyu. Taşın içi tek renk kalmaz: ikinci taban tonunda düzensiz bir bölge, uzun taşta açık üst ve koyu alt kısım, kümeli küçük lekeler. Rampaya derz tonlarıyla taş tonları arasında bir gölge tonu konursa gölgeli yüzlerde de taş içi tonlar ayrı kalır. Yan sınırlar düz derz kalır (dar taşlar dikey tuğla çizgisine dönüşmez). Komşu piksele adım küpün kenarında köşeden dönüp komşu yüzde devam eder: kenarda çift derz ya da kenara taşan tek açık nokta olmaz; aşağı bakan yüzde açık kenar yoktur. `variants` ile taşların bir kısmı aynı uzunlukta başka rampayla boyanır (ör. hafif sıcak/soğuk gri). `glow` ile derzlerin bir kısmı kızgın çatlağa dönüşür; çatlak her zaman derzin üstündedir. `glow.paths` ana çatlak güzergâhı verir: yolun yakınındaki taşlar sol/sağ yakaya ayrılır ve yalnız iki yakayı ayıran derzler kızar, böylece çatlak taşları halka gibi sarmadan tek ve kesintisiz bir çizgi olarak derzlerden geçer.
3. **Detay katmanı:** `paint_face`, `paint_net`, `paint_stroke`. Malzemenin üstünde durur; desen yeniden üretilse de silinmez.
4. **Gölge:** `set_shading` ile ortam gölgesi (başka küplere çarpan ışınlar), yön ışığı ve kenar vurgusu. Geometriden hesaplanır, boyamayı değiştirmez. Piksel bir rampaya aitse gölge renkleri çarpmaz, **rampada adım atar** (en fazla iki adım koyu, bir adım açık). Böylece palet küçük kalır ve ara tonlar çamurlaşmaz. 6+ tonlu rampada ilk iki ton derz, gerisi taş sayılır: taş gölgede derz tonuna inmez, derz ışıkta taş tonuna çıkmaz (gölgeli yüzlerde de taşlar okunur). Adı `glow` ya da `emissive` ile başlayan rampalar ışık saçar ve hiç gölgelenmez.

Renkler `define_ramp` ile tanımlanan koyudan açığa **rampalardan** gelir: `[0]` derz, `[1]` gölge, ortadakiler taban, sonuncusu ışık. Kızgın şeyler için rampanın son rengi çatlağın merkezine gelir.

Kontrol için `view_texture` küplerin **açılımlarını** büyütülmüş gösterir ve bir ölçüm satırı ekler: renk sayısı, siyaha yakın piksel oranı, komşular arası sert ton sıçraması, kızıl/sıcak vurgu oranı, vurguda 2x2 aynı renk blok oranı, en uzun düz aynı renk vurgu çizgisi, en büyük düz tek renk alan ve 12 px'ten büyük düz alanlardaki piksel oranı. Açılım düzeni: orta şerit `north | west | south | east` soldan sağa kesintisiz sarılır, `up` south'un üstünde, `down` altında. `paint_net` aynı düzende bir ızgarayla küpün tüm yüzlerini tek seferde boyar.

`paint_face` yönleri Minecraft/Blockbench varsayılan UV'leriyle aynıdır (yüze dışarıdan bakarken ilk satır üst, ilk karakter sol):

| Yüz | Üst kenar | Sol kenar | Boyut (sütun × satır) |
|---|---|---|---|
| north | +Y | +X | genişlik × yükseklik |
| south | +Y | -X | genişlik × yükseklik |
| east | +Y | +Z (south) | derinlik × yükseklik |
| west | +Y | -Z (north) | derinlik × yükseklik |
| up | north (-Z) | west (-X) | genişlik × derinlik |
| down | south (+Z) | west (-X) | genişlik × derinlik |

```json
{ "target": { "ids": ["c3"] }, "faces": ["north"],
  "rows": ["..gg..gg..",
           "..kg..gk.."],
  "legend": { "g": "amethyst_glow", "k": "amethyst_dark" } }
```

Box UV'deki çevrilmiş up/down yüzleri dahil tüm yönler Blockbench'e yüklenerek doğrulandı.

### Animasyon

Animasyonlar GeckoLib türlerinde (`geckolib_entity`, `geckolib_item`) desteklenir ve dışa aktarımda `animation.<model>.<ad>` anahtarıyla `.animation.json`'a yazılır. Java tarafında örneğin `RawAnimation.begin().thenLoop("animation.redstone_brute.walk")`.

- Değerler modelin kendi koordinat kuralındadır (`create_bone` dönüşüyle aynı): `rotation` dinlenme pozuna eklenen derece, `position` birim cinsinden ofset, `scale` çarpan. Dışa aktarımda Bedrock kuralına çevrilir (dönüşte X/Y, konumda X ters).
- Bir karenin `easing`'i önceki kareden **o kareye** geçişi belirler (GeckoLib 5 ile aynı). `catmullrom` yumuşak eğri, `step` önceki değeri tutup o karede anında atlar (Bedrock `pre`/`post` olarak yazılır).
- `add_wave` tek eksene sinüs dalgası üretir; yürüme döngüsü için bacaklara zıt faz (`phase` 0 ve 0.5) vermek yeterli.
- İzleyicide alttaki çubuktan animasyon seçilip oynatılabilir.

Pozlar Blockbench web'e yüklenerek karşılaştırıldı (catmullrom ara noktaları ve step dahil birebir aynı). GeckoLib'in catmullrom'u eğrinin başında bir önceki kare yerine başlangıç değerini kullandığı için oyunda bu geçişler çok hafif farklı görünebilir.

## Örnekler

- [`examples/redstone_brute`](examples/redstone_brute): 3B taş malzemesi, kızgın çatlaklar ve otomatik gölgeyle dokulanmış, animasyonlu GeckoLib canlısı (20 küp, yürüme/bekleme/saldırı).
- [`examples/gremlin`](examples/gremlin): konsept çiziminden yapılmış yarasa kulaklı gremlin (28 küp, 9 kemik, 3 animasyon).
- [`examples/haradur`](examples/haradur): ağır zırhlı ölü şövalye; miğfer, gürz ve kalkanla (119 küp, 25 kemik, 5 animasyon).

## Dışa aktarılan dosyalar

`outDir` (varsayılan `workspace/exports/<ad>/`) altında:

```
assets/<namespace>/
  geckolib/models/<ad>.geo.json         (GeckoLib)
  geckolib/animations/<ad>.animation.json
  textures/entity|item|block/<ad>.png
  models/block|item/<ad>.json           (Java; GeckoLib eşyada display/particle)
  items/<ad>.json                       (1.21.4+ item tanımı)
  blockstates/<ad>.json                 (java_block)
<ad>.bbmodel
```

GeckoLib türlerindeki `.bbmodel` dosyaları Blockbench'te açılırken GeckoLib'in Blockbench eklentisini gerektirir.

## Geliştirme

```bash
npm test
```

```bash
npm run typecheck
```

```bash
npm run dev:web
```

`dev:web`, Vite geliştirme sunucusunu (5173) başlatır ve WebSocket'i çalışan MCP sunucusuna yönlendirir.

```
packages/
  shared/   tipler, format kuralları, palet, dönüşüm matematiği (sunucu + izleyici ortak)
  server/   MCP sunucusu: proje deposu + geçmiş, voxel motoru, doku atlası, dışa aktarıcılar, WS köprüsü
  web/      Three.js izleyici (canlı görünüm + render_view ekran görüntüleri)
```

## Yol haritası

- ~~**Aşama 2 (detay):** `paint_face`, `texture_noise`, eşya `display` ayarları~~ ✓
- ~~**Aşama 3 (canlılık):** GeckoLib animasyonları ve izleyicide animasyon önizlemesi~~ ✓
- ~~**Aşama 4 (doku kalitesi):** katmanlar, rampalar, 3B malzemeler, 3B fırça, açılım boyama, otomatik gölge, doku görüntüleme~~ ✓
