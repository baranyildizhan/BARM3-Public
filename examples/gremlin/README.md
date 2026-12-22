# Gremlin

Kocaman yarasa kulaklı, turuncu gözlü, kambur küçük bir gremlin. Verilen konsept çiziminden yola çıkılarak BARM3 ile Claude tarafından yapıldı.

![Görünümler](preview_views.png)

- **Tür:** GeckoLib 5 canlı (`geckolib_entity`), namespace `barm3`
- **Geometri:** 28 küp, 9 kemik (`root` → `body` → `head` → `ear_left`, `ear_right`; `body` → `arm_left`, `arm_right`; `root` → `leg_left`, `leg_right`). Yaklaşık 1,4 blok boyunda; kulaklar uçtan uca ~2,2 blok.
- **Doku:** 64×64. Katmanlar:
  - **Malzeme:** tüm vücutta (kafa, gövde, kollar, bacaklar) aynı kahverengi tonlar; gövde ve uzuvlardaki seyrek benek deseni (`texture_pattern speckle`) ilk mavi sürümle piksel piksel aynı, yalnız `skin` rampasının renkleri kafa rampasına (`hide`) çekildi.
  - **Detay:** krem karın, çekik turuncu gözler ve dikey göz bebekleri, dişli sırıtış ve burun delikleri, kulak içlerinde pembe deri, kafanın üstünde koyu çizgiler, el ve ayaklarda fildişi pençeler.
  - **Gölge:** ortam gölgesi, yön ışığı ve kenar vurgusu (`set_shading`); göz rampası (`glow_eye`) gölgelenmez.
- **Animasyonlar:**
  - `animation.gremlin.idle`: 2,4 sn döngü. Nefes alma, kafa sallanması, kulak seğirmesi.
  - `animation.gremlin.walk`: 0,8 sn döngü. Bacak ve kol salınımı, gövde sallanması, kulak sarkması.
  - `animation.gremlin.attack`: 0,6 sn, bir kez. İki pençeyle yukarıdan aşağı tırmalama; kulaklar geriye yatar.

| Yüz (yakın çekim) | Yürüme | Saldırı |
|---|---|---|
| ![yüz](preview_face.png) | ![yürüme](preview_walk.png) | ![saldırı](preview_attack.png) |

## Dosyalar

| Dosya | Ne işe yarar |
|---|---|
| `assets/barm3/...` | GeckoLib dosyaları (`geo.json`, `animation.json`, doku). Modunun `src/main/resources` klasörüne kopyala; namespace'i kendi mod id'ne göre değiştir. |
| `gremlin.bbmodel` | Blockbench projesi (GeckoLib Blockbench eklentisi gerekir). |
| `gremlin.barm3.json` | BARM3 proje dosyası: modeli Claude ile düzenlemeye devam etmek için. |
| `preview_*.png` | Önizleme görüntüleri. |

## BARM3'te açmak

```bash
mkdir -p workspace/projects
```

```bash
cp examples/gremlin/gremlin.barm3.json workspace/projects/
```

Sonra Claude'a `open_project` ile `gremlin` projesini açmasını söyle.
