# Haradur

Taç dikenli miğferi, boynuzlu omuzluğu, zincirli dikenli gürzü ve dikenli kule kalkanıyla ağır zırhlı, **ölü** bir şövalye. Verilen konsept görseli ve oyun içi ekran görüntülerinden yola çıkılarak BARM3 ile Claude tarafından yapıldı. Zırhın tamamı çelik grisi; yalnız gürz bronz ve kor çekirdekli.

![Görünümler](preview_views.png)

- **Tür:** GeckoLib 5 canlı (`geckolib_entity`), namespace `barm3`
- **Boyut:** 38 × 56 × 29 birim. Miğferin tepesi 49 birim (~3,1 blok), taç dikenleriyle 56 birim (3,5 blok).
- **Geometri:** 119 küp, 25 kemik.
- **Doku:** 128×256, 35 renk. Katmanlar: düz renk → hafif gürültü → elle çizilmiş detay → otomatik gölge (`ao 0.5, light 0.4, edges 0.35`). Zırh `steel` rampasında (sol omuzlukla aynı tonlar), eski kırmızı lake/kumaş yerleri koyu gri `dark` rampasında. Gürz `bronze` + `glow_ember`; gözler de kor rengi (gölgelenmez).

## Animasyonlar

Hepsi `assets/barm3/geckolib/animations/haradur.animation.json` içinde. Java tarafında örneğin `RawAnimation.begin().thenLoop("animation.haradur.walk")`.

| Animasyon | Tür | Süre | Ne olur |
|---|---|---|---|
| `animation.haradur.idle` | döngü | 4,0 sn | Kambur, tetikte bekler; ağır ağır salınır, gürz elinin altında sarkaç gibi sallanır. İki ani seğirme: kafası bir yana kırılıp gövdesi irkilir (1,4. sn), kafası titrer ve gürz kolu silkelenir (3,1. sn). |
| `animation.haradur.walk` | döngü | 1,0 sn | Öne eğik, kalkanı önde saldırgan sokulma. Topuk-burun basar; sağ ayağa basarken çöküp yalpalar. Gürz arkasında **yerde sürüklenir**, pürüzlere takılıp sıçrar. Adım boyuyla uyumlu hız: **~19 birim/sn (1,19 blok/sn)**. |
| `animation.haradur.attack_swing` | tek sefer | 1,7 sn | Kalkanıyla birlikte sağa kurulur (kalkan önünü kapatır, top sağ omzunun arkasında yükselir), sonra bütün gövdesiyle sağdan sola savurur ve sağ ayağıyla öne atılır. **Vuruş anı ≈ 0,66 sn**: top tam önden, göğüs hizasında (yerden ~30 birim), ~45 birim (2,8 blok) öteden geçer. |
| `animation.haradur.shield_bash` | tek sefer | 1,1 sn | Kalkanın arkasına büzülür, sol omzuyla patlayarak öne atılır, sol ayağını yere vurur. **Vuruş anı ≈ 0,45 sn**: kalkan dümdüz öne bakarak ileri fırlar; gürz arkadan savrulup yetişir. |
| `animation.haradur.smash` | tek sefer | 1,7 sn | Gürzü başının üstünden sırtına sarkıtıp geri gerilir, bütün ağırlığıyla yere indirir; darbede sarsılır, kafasını kaldırıp bakar, sonra topu yerden çekip doğrulur. **Yere çarpma ≈ 0,74 sn**, ~42 birim (2,6 blok) önde. |

| Savurma | Kalkan darbesi |
|---|---|
| ![savurma](preview_attack_swing.png) | ![kalkan darbesi](preview_shield_bash.png) |

| Ezme (smash) | Yürüme |
|---|---|
| ![ezme](preview_smash.png) | ![yürüme](preview_walk.png) |

Kalkan darbesinin vuruş anı (dört açıdan):

![kalkan darbesi, vuruş anı](preview_shield_bash_hit.png)

### Animasyonlar nasıl üretildi

Anahtar kareler elle girilmedi; [`build_animations.mjs`](build_animations.mjs) üretir ve proje dosyasına yazar:

```bash
node examples/haradur/build_animations.mjs
```

- **Gövde, kollar:** zaman → poz izleri (easing'li). Sayıları değiştirip yeniden çalıştırmak yeter.
- **Bacaklar:** IK. Kalça nereye giderse gitsin ayak hedefte kalır; ayak bileği kemiği tabanı yere düz tutar.
- **Kafa:** dünya yönüyle verilir; gövde kurulurken kafa hedefe kilitli kalır.
- **Kalkan:** ön kola kayışla bağlı gibi çözülür (yönünü kolun dönüşü belirler, el kalkanın içinden geçmez).
- **Zincir ve top:** fizik simülasyonu (üç parçalı sarkaç; yerçekimi, zemin ve gövde/kafa çarpışması, yürürken zemin sürtünmesi). Sonuç `chain_1`, `chain_2`, `flail_ball` kemiklerinin dönüşlerine çevrilir.
- **Peştamal, tasetler, arka kumaş:** yaylı sarkaç; bacak kalkınca itilir, atılmalarda geride kalır.
- Hepsi 30 kare/sn örneklenir; doğrusal ara kareler atılır. Vuruş animasyonları temel duruşta başlar ve biter.

## İskelet

```
root
├─ hips                      kalça, kemer
│  ├─ torso                  karın, göğüs, boyunluk
│  │  ├─ head                miğfer, taç, sakal
│  │  ├─ pauldron_right      boynuzlu büyük omuzluk + püsküller
│  │  ├─ pauldron_left       küçük omuzluk
│  │  ├─ arm_right           gürzü tutan kol (omuz)
│  │  │  └─ forearm_right    dirsek: kolluk, eldiven
│  │  │     └─ flail         sap (pivot avuçta)
│  │  │        └─ chain_1 → chain_2 → flail_ball
│  │  └─ arm_left            kalkan kolu (omuz)
│  │     └─ forearm_left     dirsek
│  │        └─ shield        kalkan (pivot kol bağında)
│  ├─ loincloth              ön peştamal (pivot kemerde)
│  ├─ tasset_right / tasset_left
│  └─ cloth_back             arka kumaş
├─ leg_right → shin_right → foot_right    kalça → diz → bilek
└─ leg_left  → shin_left  → foot_left
```

- **Sağ/sol:** adlar canlının kendi sağına/soluna göredir. Gürz **sağ** elde, kalkan **sol** kolda (karşıdan bakınca gürz solda). BARM3 koordinatında sağ taraf +X'tir; dışa aktarılan `geo.json` Bedrock kuralıyla X'i ters çevirir.
- **Dinlenme dönüşleri:** `arm_right [0,0,8]`, `arm_left [0,0,-8]`, `chain_1 [0,0,-8]` (zincir dik sarksın diye kolun açısını geri alır), `shield [0,-12,8]`.
- Omuzluklar gövdeye bağlıdır; animasyonlarda kolun dönüşünün ~%30'unu izlerler.

## Dosyalar

| Dosya | Ne işe yarar |
|---|---|
| `assets/barm3/...` | GeckoLib dosyaları (`geo.json`, `animation.json`, doku). Modunun `src/main/resources` klasörüne kopyala; namespace'i kendi mod id'ne göre değiştir. |
| `haradur.bbmodel` | Blockbench projesi (GeckoLib Blockbench eklentisi gerekir). |
| `haradur.barm3.json` | BARM3 proje dosyası: modeli Claude ile düzenlemeye devam etmek için. |
| `build_animations.mjs` | Animasyonları yeniden üreten betik (`haradur.barm3.json` içine yazar). |
| `preview_*.png` | Önizleme görüntüleri. |

## BARM3'te açmak

```bash
mkdir -p workspace/projects
```

```bash
cp examples/haradur/haradur.barm3.json workspace/projects/
```

Sonra Claude'a `open_project` ile `haradur` projesini açmasını söyle. Animasyonları betikle yeniden ürettiysen, sunucuda proje açıkken dosyanın üstüne yazma: önce dosyayı kopyala, sonra `open_project` ile yeniden aç.
