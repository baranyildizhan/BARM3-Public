"""Redstone devini BARM3 araçlarıyla sıfırdan kuran araç çağrılarını üretir (doku v5).

Doku ilkeleri (önceki dokulara gelen geri bildirimlerden):
- Palet disiplini: taş rampası 2 derz tonu + 1 gölge tonu (sd) + 4 taş tonu; aynı açıklıkta hafif sıcak ve hafif
  soğuk iki varyant (taşların ~%40'ı). Gölge rampa adımlarına yuvarlanır (taş gölgede derz tonuna inmez, sd sayesinde
  gölgede de taş içi tonlar ayrı kalır), toplam ~21 renk, siyaha yakın ton yok.
- Taşlar yuvarlak ve hepsi aynı ışık mantığıyla gölgelenir: ışık yukarıdan; üst kenar açık, alt iç kenar koyu,
  içi tek renk değil: ikinci taban tonunda bir bölge, uzun taşta açık üst / koyu alt kısım, küçük lekeler
  (view_texture ölçümünde 12 px'ten büyük düz tek renk alanlar v4'te %38, v5'te %15). Sınırlar 1 px derz; derz tek renk değil (köşelerde ve
  kümelerde en koyu, gerisi bir ton açık). Küp kenarında çift derz ve kenara taşan tek açık nokta yok.
- Kafa gövdeyle aynı taş; yalnız göz çukurları biraz koyu.
- Redstone yalnız kırmızı tonlar (glow_* rampaları gölgelenmez); çatlaklar hep derzin üstünden, 1 px, ana yollar
  boyunca kesintisiz. Ağız ve gözler ortası parlak, kenarı koyu.

Kullanım:  python3 generate_steps.py > steps.json
Çıktı: [["araç_adı", {parametreler}], ...]; BARM3'e sırayla gönderilince model kurulur.
"""
import json, sys
cubes = [
  dict(name="hump", bone="body", **{"from": [-13, 18, -20]}, to=[13, 40, 2]),
  dict(name="ridge", bone="body", **{"from": [-9, 40, -16]}, to=[9, 44, -2]),
  dict(name="rear", bone="body", **{"from": [-10, 16, 0]}, to=[10, 32, 24], rotation=[8, 0, 0], origin=[0, 32, 0]),
  dict(name="rock_back_1", bone="body", **{"from": [-6, 31, 4]}, to=[3, 36, 13], rotation=[10, 18, 0], origin=[-1, 32, 8]),
  dict(name="rock_back_2", bone="body", **{"from": [1, 29, 13]}, to=[8, 33, 20], rotation=[10, -12, 4], origin=[4, 30, 16]),
  dict(name="head", bone="head", **{"from": [-7, 19, -33]}, to=[7, 33, -19]),
  dict(name="brow", bone="head", **{"from": [-8, 29, -34]}, to=[8, 33, -27]),
  dict(name="jaw", bone="head", **{"from": [-6, 15, -32]}, to=[6, 20, -22]),
  dict(name="shoulder", bone="arm_left", **{"from": [12, 28, -21]}, to=[24, 42, -7]),
  dict(name="shoulder_rock", bone="arm_left", **{"from": [15, 41, -18]}, to=[21, 45, -11], rotation=[0, 0, -12], origin=[18, 41, -14]),
  dict(name="forearm", bone="arm_left", **{"from": [13, 8, -20]}, to=[23, 28, -8]),
  dict(name="fist", bone="arm_left", **{"from": [11, 0, -22]}, to=[25, 9, -6]),
  dict(name="thigh", bone="leg_left", **{"from": [5, 8, 12]}, to=[14, 22, 24]),
  dict(name="foot", bone="leg_left", **{"from": [4, 0, 11]}, to=[15, 8, 25]),
]
for c in cubes: c["color"] = "s3"

# kafa north 14x14 (sol = +X); satır 0 = y 33. Kaş ayrı küp (y 29-33 önde) → gözler kaşın hemen altında.
# Göz çukuru: s0 çerçeve, yanında ve altında bir ton koyu (s1) gölge; kafanın geri kalanı gövdeyle aynı taş.
eye_rows = [
  ".kkkkk..kkkkk.",
  "dkBYBk..kBYBkd",
  "dkRBRk..kRBRkd",
  ".dkkkd..dkkkd.",
  "..ddd....ddd..",
]
# çene north 12x5: ortası parlak kızgın ağız, üstte ve altta birbirine geçen dişler
jaw_rows = [
  "............",
  ".kkkkkkkkkk.",
  ".kTdryyrdTk.",
  "..kTrrrrTk..",
  "...kkkkkk...",
]
# ana çatlak güzergâhları: sırt omurgası, omuzlara inen iki kol, ön kamburda kısa çatlak.
# Çatlak bu yolların iki yakasını ayıran derzlerin üstünden gider (taşın ortasından geçmez).
CRACKS = [
  [[0, 44, -16], [0, 44, -2], [0, 40, 2], [0, 32, 2], [0, 31.4, 4], [0, 28.75, 23.5]],
  [[1, 44, -9], [9, 44, -12], [9, 41, -13], [12, 40.5, -14], [12, 42, -14.5], [24, 42, -13], [24, 32, -13]],
  [[-1, 44, -6], [-9, 44, -8.5], [-9, 41, -10], [-12, 40.5, -11.5], [-12, 42, -12.5], [-24, 42, -14.5], [-24, 34, -14.5]],
  [[6, 40, -16], [6.5, 40, -20], [6, 31, -20]],
]
# taşların ~%40'ı hafif sıcak ya da soğuk gri (derzler hep ana rampadan)
VARIANTS = [{"ramp": "stone_warm", "share": 0.2}, {"ramp": "stone_cool", "share": 0.2}]

def cobble(target, scale, seed, amount=None, minY=None):
  a = {"target": target, "pattern": "cobble", "ramp": "stone", "scale": scale, "seed": seed, "variants": VARIANTS}
  if amount is not None:
    a["glow"] = {"ramp": "glow_redstone", "amount": amount, "width": 4, "minY": minY, "upBias": 0.8, "paths": CRACKS}
  return ["texture_pattern", a]

steps = [
  ["new_model", {"name": "redstone_brute", "type": "geckolib_entity"}],
  ["define_colors", {"colors": {
    # taş: soğuk koyudan sıcak açığa (ton kayması); s0-s1 derz, sd gölgedeki taş
    "s0": "#45444d", "s1": "#5d5c66", "sd": "#6a6972", "s2": "#77767e", "s3": "#908f95", "s4": "#a9a8aa", "s5": "#c6c3bd",
    # varyantlar: aynı açıklıkta hafif sıcak ve hafif soğuk gri
    "w2": "#7a7576", "w3": "#938d8d", "w4": "#aba5a2", "w5": "#c7c0b5",
    "c2": "#737580", "c3": "#8b8e98", "c4": "#a4a7af", "c5": "#c2c3c4",
    "glow_r0": "#6e1410", "glow_r1": "#a8170f", "glow_r2": "#e0241a", "glow_r3": "#ff5a46",
    "glow_e0": "#7a2a08", "glow_e1": "#d9590f", "glow_e2": "#ff9a1f", "glow_e3": "#ffd45a"}}],
  ["define_ramp", {"name": "stone", "colors": ["s0", "s1", "sd", "s2", "s3", "s4", "s5"]}],
  ["define_ramp", {"name": "stone_warm", "colors": ["s0", "s1", "sd", "w2", "w3", "w4", "w5"]}],
  ["define_ramp", {"name": "stone_cool", "colors": ["s0", "s1", "sd", "c2", "c3", "c4", "c5"]}],
  ["define_ramp", {"name": "glow_redstone", "colors": ["glow_r0", "glow_r1", "glow_r2", "glow_r3"]}],
  ["define_ramp", {"name": "glow_eye", "colors": ["glow_e0", "glow_e1", "glow_e2", "glow_e3"]}],
  ["create_bone", {"name": "body", "pivot": [0, 24, 2], "parent": "root"}],
  ["create_bone", {"name": "head", "pivot": [0, 28, -19], "parent": "body"}],
  ["create_bone", {"name": "arm_left", "pivot": [16, 38, -14], "parent": "body"}],
  ["create_bone", {"name": "arm_right", "pivot": [-16, 38, -14], "parent": "body"}],
  ["create_bone", {"name": "leg_left", "pivot": [9, 20, 18], "parent": "root"}],
  ["create_bone", {"name": "leg_right", "pivot": [-9, 20, 18], "parent": "root"}],
  ["add_cubes", {"cubes": cubes}],  # c1..c14
  ["transform", {"target": {"bone": "arm_left"}, "op": "mirror", "axis": "x", "toBone": "arm_right"}],  # c15..c18
  ["transform", {"target": {"bone": "leg_left"}, "op": "mirror", "axis": "x", "toBone": "leg_right"}],  # c19..c20
  # malzeme: kızgın derzler sırtta ve omuz üstlerinde (minY) ve ana çatlak yollarında; bacaklar sade.
  # Kafa da gövdeyle aynı taş.
  cobble({"bone": "body"}, 7.5, 21, 0.12, 30),
  cobble({"bone": "arm_left"}, 6, 31, 0.1, 37),
  cobble({"bone": "arm_right"}, 6, 32, 0.1, 37),
  cobble({"bone": "leg_left"}, 6, 41),
  cobble({"bone": "leg_right"}, 6, 42),
  cobble({"bone": "head"}, 6, 51, 0.1, 31),
  # yüz: gözler (turuncu, ortası sarı) ve ağız
  ["paint_face", {"target": {"ids": ["c6"]}, "faces": ["north"], "rows": eye_rows, "offset": [0, 4],
     "legend": {"k": "s0", "d": "s1", "B": "glow_e2", "Y": "glow_e3", "R": "glow_e1"}}],
  ["paint_face", {"target": {"ids": ["c8"]}, "faces": ["north"], "rows": jaw_rows,
     "legend": {"k": "s0", "T": "s4", "d": "glow_r1", "r": "glow_r2", "y": "glow_r3"}}],
  ["set_shading", {"ao": 0.7, "light": 0.5, "edges": 0.3}],
  ["get_model_info", {}],
]
ANIMATIONS = json.loads(r"""
[
 [
  "create_animation",
  {
   "name": "walk",
   "length": 1.2,
   "loop": "loop"
  }
 ],
 [
  "add_wave",
  {
   "animation": "walk",
   "bone": "arm_left",
   "channel": "rotation",
   "axis": "x",
   "amplitude": 24
  }
 ],
 [
  "add_wave",
  {
   "animation": "walk",
   "bone": "arm_right",
   "channel": "rotation",
   "axis": "x",
   "amplitude": 24,
   "phase": 0.5
  }
 ],
 [
  "add_wave",
  {
   "animation": "walk",
   "bone": "leg_left",
   "channel": "rotation",
   "axis": "x",
   "amplitude": 22,
   "phase": 0.5
  }
 ],
 [
  "add_wave",
  {
   "animation": "walk",
   "bone": "leg_right",
   "channel": "rotation",
   "axis": "x",
   "amplitude": 22
  }
 ],
 [
  "add_wave",
  {
   "animation": "walk",
   "bone": "body",
   "channel": "position",
   "axis": "y",
   "amplitude": 0.8,
   "period": 0.6,
   "phase": 0.25
  }
 ],
 [
  "add_wave",
  {
   "animation": "walk",
   "bone": "body",
   "channel": "rotation",
   "axis": "z",
   "amplitude": 3
  }
 ],
 [
  "add_wave",
  {
   "animation": "walk",
   "bone": "head",
   "channel": "rotation",
   "axis": "x",
   "amplitude": 4,
   "period": 0.6
  }
 ],
 [
  "create_animation",
  {
   "name": "idle",
   "length": 3,
   "loop": "loop"
  }
 ],
 [
  "add_wave",
  {
   "animation": "idle",
   "bone": "body",
   "channel": "position",
   "axis": "y",
   "amplitude": 0.5,
   "phase": 0.25
  }
 ],
 [
  "add_wave",
  {
   "animation": "idle",
   "bone": "head",
   "channel": "rotation",
   "axis": "y",
   "amplitude": 8
  }
 ],
 [
  "add_wave",
  {
   "animation": "idle",
   "bone": "head",
   "channel": "rotation",
   "axis": "x",
   "amplitude": 3,
   "period": 1.5
  }
 ],
 [
  "create_animation",
  {
   "name": "attack",
   "length": 1.0,
   "loop": "once"
  }
 ],
 [
  "set_keyframes",
  {
   "animation": "attack",
   "keyframes": [
    {
     "bone": "arm_left",
     "channel": "rotation",
     "time": 0,
     "value": [
      0,
      0,
      0
     ]
    },
    {
     "bone": "arm_left",
     "channel": "rotation",
     "time": 0.4,
     "value": [
      150,
      0,
      -10
     ],
     "easing": "easeOutCubic"
    },
    {
     "bone": "arm_left",
     "channel": "rotation",
     "time": 0.55,
     "value": [
      -15,
      0,
      0
     ],
     "easing": "easeInCubic"
    },
    {
     "bone": "arm_left",
     "channel": "rotation",
     "time": 1.0,
     "value": [
      0,
      0,
      0
     ],
     "easing": "easeInOutSine"
    },
    {
     "bone": "arm_right",
     "channel": "rotation",
     "time": 0,
     "value": [
      0,
      0,
      0
     ]
    },
    {
     "bone": "arm_right",
     "channel": "rotation",
     "time": 0.4,
     "value": [
      150,
      0,
      10
     ],
     "easing": "easeOutCubic"
    },
    {
     "bone": "arm_right",
     "channel": "rotation",
     "time": 0.55,
     "value": [
      -15,
      0,
      0
     ],
     "easing": "easeInCubic"
    },
    {
     "bone": "arm_right",
     "channel": "rotation",
     "time": 1.0,
     "value": [
      0,
      0,
      0
     ],
     "easing": "easeInOutSine"
    },
    {
     "bone": "body",
     "channel": "rotation",
     "time": 0,
     "value": [
      0,
      0,
      0
     ]
    },
    {
     "bone": "body",
     "channel": "rotation",
     "time": 0.4,
     "value": [
      -12,
      0,
      0
     ],
     "easing": "easeOutCubic"
    },
    {
     "bone": "body",
     "channel": "rotation",
     "time": 0.55,
     "value": [
      10,
      0,
      0
     ],
     "easing": "easeInCubic"
    },
    {
     "bone": "body",
     "channel": "rotation",
     "time": 1.0,
     "value": [
      0,
      0,
      0
     ],
     "easing": "easeInOutSine"
    },
    {
     "bone": "head",
     "channel": "rotation",
     "time": 0,
     "value": [
      0,
      0,
      0
     ]
    },
    {
     "bone": "head",
     "channel": "rotation",
     "time": 0.4,
     "value": [
      15,
      0,
      0
     ]
    },
    {
     "bone": "head",
     "channel": "rotation",
     "time": 0.6,
     "value": [
      -8,
      0,
      0
     ],
     "easing": "step"
    },
    {
     "bone": "head",
     "channel": "rotation",
     "time": 1.0,
     "value": [
      0,
      0,
      0
     ]
    }
   ]
  }
 ]
]
""")
steps += ANIMATIONS
json.dump(steps, sys.stdout)
print(f"{len(steps)} adım", file=sys.stderr)
