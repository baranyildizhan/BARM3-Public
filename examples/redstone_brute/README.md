# Redstone Devi

Minecraft Legends'taki Redstone Monstrosity tarzından esinlenen, dört ayaklı bir taş dev. BARM3 ile Claude tarafından yapıldı.

![Blockbench'te görünüm](preview_blockbench.png)

- **Tür:** GeckoLib 5 canlı (`geckolib_entity`), namespace `barm3`
- **Geometri:** 20 küp, 7 kemik (`root` → `body` → `head`, `arm_left`, `arm_right`; `root` → `leg_left`, `leg_right`), yaklaşık 3 × 2,8 blok
- **Doku:** 256×256, 21 renk. Katmanlar:
  - **Malzeme:** 3B parke taşı (`texture_pattern cobble`). Taşlar yuvarlak, ışık yukarıdan: üst kenar açık, alt iç kenar koyu. Taşın içi tek renk değil: ikinci taban tonunda bir bölge, uzun taşta açık üst ve koyu alt kısım, küçük lekeler. Taşların ~%40'ı hafif sıcak ya da soğuk gri. Derzler 1 px ve iki tonlu (köşelerde en koyu). Redstone çatlakları derzlerin üstünden gider: sırt omurgası, omuzlara inen iki kol ve ön kamburda kısa bir çatlak (`glow.paths`), sırtta ve omuz üstlerinde seyrek rastgele kızgın derzler; bacaklar sade. Kafa gövdeyle aynı taş.
  - **Detay:** turuncu gözler ve hafif koyu göz çukurları, dişli ve ortası parlak ağız (`paint_face`).
  - **Gölge:** ortam gölgesi, yön ışığı ve kenar vurgusu (`set_shading`), rampa adımlarına yuvarlanmış; kızgın rampalar gölgelenmez.
- **Animasyonlar:** `animation.redstone_brute.walk` (1,2 sn döngü), `animation.redstone_brute.idle` (3 sn döngü), `animation.redstone_brute.attack` (1 sn, bir kez)

| Yüz (yakın çekim) | Yürüme | Saldırı |
|---|---|---|
| ![yüz](preview_face.png) | ![yürüme](preview_walk.png) | ![saldırı](preview_attack.png) |

v4 ve v5 dokularının Blockbench'teki karşılaştırması. v5'te büyük taşların içi tek renk olmaktan çıktı ve gölgeli yüzlerde taş tonları birbirine karışmıyor: 12 px'ten büyük düz tek renk alanlardaki pikseller %38'den %15'e indi, palet 20'den 21 renge çıktı. Önceki sürümler [`history/`](history) klasöründe. İlk sürümden bu yana: 4. aşamada 1057 renk ve %20,5 siyaha yakın piksel; v5'te 21 renk ve %0.

![önce / sonra](before_after.png)

## Dosyalar

| Dosya | Ne işe yarar |
|---|---|
| `assets/barm3/...` | GeckoLib dosyaları (`geo.json`, `animation.json`, doku). Modunun `src/main/resources` klasörüne kopyalanabilir; namespace'i kendi mod id'ne göre değiştir. |
| `redstone_brute.bbmodel` | Blockbench projesi (GeckoLib Blockbench eklentisi gerekir). |
| `redstone_brute.barm3.json` | BARM3 proje dosyası: modeli Claude ile düzenlemeye devam etmek için. |
| `generate_steps.py` | Modeli sıfırdan kuran 40 araç çağrısını üretir (doku ilkeleri dosyanın başında). |
| `preview_*.png`, `before_after.png` | Önizleme görüntüleri. |
| `history/` | Önceki doku sürümleri (doku, proje, önizleme, betik). |

## BARM3'te açmak

Proje dosyasını çalışma klasörüne kopyala, sonra Claude'a `open_project` ile açmasını söyle:

```bash
mkdir -p workspace/projects
```

```bash
cp examples/redstone_brute/redstone_brute.barm3.json workspace/projects/
```

## Sıfırdan yeniden üretmek

```bash
python3 examples/redstone_brute/generate_steps.py > steps.json
```

`steps.json`, `[["araç_adı", {parametreler}], ...]` biçiminde araç çağrıları içerir; BARM3'e sırayla gönderildiğinde aynı modeli, dokuyu ve animasyonları kurar.
