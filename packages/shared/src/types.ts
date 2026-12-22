/** Blockbench ile aynı birim: 1 birim = 1 piksel = 1/16 blok. Y yukarı, ön yüz = north = -Z. */
export type Vec3 = [number, number, number];

export const FACES = ['north', 'east', 'south', 'west', 'up', 'down'] as const;
export type FaceName = (typeof FACES)[number];

export const PROJECT_TYPES = ['geckolib_entity', 'geckolib_item', 'java_block', 'java_item'] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];

export type Axis = 'x' | 'y' | 'z';

/** [u1, v1, u2, v2] doku pikseli; u1>u2 veya v1>v2 ise o yönde çevrilmiş (Blockbench ile aynı). */
export type UV = [number, number, number, number];

/**
 * Bir yüzün pikselleri, [satır][sütun]. null = yüzün düz rengi.
 * Yön (Minecraft/Blockbench varsayılanı, yüze dışarıdan bakarken):
 * yan yüzlerde üst = +Y; up yüzünde üst = north (-Z), sol = west (-X); down yüzünde üst = south (+Z), sol = west.
 */
export type FacePixels = (string | null)[][];

export const DISPLAY_SLOTS = [
  'thirdperson_righthand',
  'thirdperson_lefthand',
  'firstperson_righthand',
  'firstperson_lefthand',
  'gui',
  'head',
  'ground',
  'fixed',
] as const;
export type DisplaySlot = (typeof DISPLAY_SLOTS)[number];

export const CHANNELS = ['rotation', 'position', 'scale'] as const;
export type Channel = (typeof CHANNELS)[number];

/**
 * GeckoLib'in desteklediği geçiş türleri. Bir anahtar karenin easing'i, ÖNCEKİ kareden ona geçişi belirler
 * (GeckoLib 5 BakedAnimationsAdapter ile aynı). step: önceki değer korunur, bu karede anında atlanır.
 */
export const EASINGS = [
  'linear',
  'step',
  'catmullrom',
  'easeInSine',
  'easeOutSine',
  'easeInOutSine',
  'easeInQuad',
  'easeOutQuad',
  'easeInOutQuad',
  'easeInCubic',
  'easeOutCubic',
  'easeInOutCubic',
  'easeInBack',
  'easeOutBack',
  'easeInOutBack',
  'easeOutBounce',
  'easeOutElastic',
] as const;
export type Easing = (typeof EASINGS)[number];

export interface Keyframe {
  /** saniye */
  time: number;
  /** Modelin kendi koordinat kuralında (create_bone dönüşüyle aynı); dışa aktarımda Bedrock'a çevrilir. */
  value: Vec3;
  easing?: Easing;
}

export interface Animation {
  name: string;
  /** saniye */
  length: number;
  /** once: bir kez, loop: döngü, hold: son karede kal */
  loop: 'once' | 'loop' | 'hold';
  /** kemik adı → kanal → anahtar kareler (zamana göre sıralı) */
  tracks: Record<string, Partial<Record<Channel, Keyframe[]>>>;
}

export interface DisplayTransform {
  rotation: Vec3;
  translation: Vec3;
  scale: Vec3;
}
export const AXIS_INDEX: Record<Axis, 0 | 1 | 2> = { x: 0, y: 1, z: 2 };

/** GeckoLib'de "bone", Blockbench'te "group". Java formatlarında sadece klasör işlevi görür. */
export interface Bone {
  name: string;
  parent: string | null;
  /** Dönüş merkezi (model uzayında, mutlak koordinat). */
  pivot: Vec3;
  /** Derece, Blockbench sırası (ZYX). */
  rotation: Vec3;
}

export interface Cube {
  id: string;
  name: string;
  bone: string | null;
  from: Vec3;
  to: Vec3;
  /** Palet adı veya #rrggbb. */
  color: string;
  /** Yüz bazında renk (verilmeyen yüzler `color` kullanır). */
  faceColors?: Partial<Record<FaceName, string>>;
  /** Derece. Java formatlarında tek eksen, 22.5° adımlar. */
  rotation?: Vec3;
  /** Küp dönüş merkezi. Verilmezse küp merkezi kullanılır. */
  origin?: Vec3;
  inflate?: number;
  /** DETAY katmanı: elle çizilen pikseller (paint_face, paint_net, paint_stroke). Boyutu yüzün texel boyutuna eşittir. */
  paint?: Partial<Record<FaceName, FacePixels>>;
  /** MALZEME katmanı: desen üreteçleri (texture_pattern, texture_noise). Detay katmanı bunun üstüne çizilir. */
  material?: Partial<Record<FaceName, FacePixels>>;
  /** Voxel araçlarıyla üretildi; aynı kemikteki voxel küpleriyle otomatik birleştirilebilir. */
  voxel: boolean;
}

export interface Project {
  version: 1;
  name: string;
  type: ProjectType;
  namespace: string;
  /** Renk adı -> #rrggbb */
  palette: Record<string, string>;
  bones: Bone[];
  cubes: Cube[];
  nextId: number;
  /** Eşya görüntüleme ayarları (elde, envanterde...). Verilmeyen yuvalar varsayılanı kullanır. */
  display?: Partial<Record<DisplaySlot, DisplayTransform>>;
  /** GeckoLib animasyonları */
  animations?: Animation[];
  /** Renk rampaları: koyudan açığa sıralı renk adları/hex'ler */
  ramps?: Record<string, string[]>;
  /** Dokuya işlenen otomatik gölge (en son katman) */
  shading?: ShadingSettings;
}

export interface ShadingSettings {
  enabled: boolean;
  /** Ortam gölgesi: başka küplerin altında/yanında kalan yerleri karartır (0..1) */
  ao: number;
  /** Yön ışığı: üst yüzler hafif açık, alt yüzler koyu (0..1) */
  light: number;
  /** Kenar vurgusu: yan yüzlerin üst kenarı parlak, alt kenarı koyu (0..1) */
  edges: number;
}

/** Dışa aktarılacak doku atlası; izleyici birebir aynısını gösterir. */
export interface TextureInfo {
  width: number;
  height: number;
  /** base64 PNG */
  png: string;
  uv: Record<string, Partial<Record<FaceName, UV>>>;
}

/** Tool'larda küp seçmek için ortak seçici. Verilen tüm alanlar AND ile birleşir. */
export interface Target {
  ids?: string[];
  bone?: string;
  /** Kemik ve tüm alt kemikleri */
  boneTree?: string;
  color?: string;
  box?: { from: Vec3; to: Vec3 };
  /** intersect: kutuya değen küpler, inside: tamamen içindeki küpler */
  boxMode?: 'intersect' | 'inside';
  all?: boolean;
}

// ---- Sunucu <-> izleyici (WebSocket) protokolü ----

export type ViewName =
  | 'front'
  | 'back'
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'iso'
  | 'iso_back'
  | 'overview';

export interface RenderRequest {
  view: ViewName;
  width: number;
  height: number;
  highlight?: string[];
  showBones?: boolean;
  showGrid?: boolean;
  /** Küp kenar çizgileri (varsayılan true) */
  edges?: boolean;
  /** Bu animasyonun pozuyla çiz */
  animation?: string;
  /** Tek kare için zaman (saniye) */
  time?: number;
  /** >1 ise animasyon boyunca eşit aralıklı karelerden film şeridi */
  frames?: number;
  /** Kamerayı sadece bu küplere sığdır (yakın çekim) */
  focus?: string[];
}

export interface ActivityEntry {
  time: number;
  tool: string;
  summary: string;
  ok: boolean;
}

export type ServerMessage =
  | { type: 'state'; project: Project; revision: number; texture: TextureInfo | null }
  | { type: 'activity'; entry: ActivityEntry; changed?: string[] }
  | { type: 'history'; entries: ActivityEntry[] }
  | { type: 'render'; id: string; request: RenderRequest };

export type ClientMessage =
  | { type: 'hello'; role: 'viewer' | 'headless' }
  | { type: 'render_result'; id: string; dataUrl?: string; error?: string };
