import type { Animation, Channel, Easing, Keyframe, Vec3 } from './types.js';

export interface BonePose {
  rotation: Vec3;
  position: Vec3;
  scale: Vec3;
}
export type Pose = Record<string, BonePose>;

export const CHANNEL_DEFAULT: Record<Channel, Vec3> = {
  rotation: [0, 0, 0],
  position: [0, 0, 0],
  scale: [1, 1, 1],
};

const PI = Math.PI;
const c1 = 1.70158;
const c2 = c1 * 1.525;
const c3 = c1 + 1;

function bounceOut(x: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (x < 1 / d1) return n1 * x * x;
  if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75;
  if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375;
  return n1 * (x -= 2.625 / d1) * x + 0.984375;
}

/** easings.net ile aynı eğriler (GeckoLib bunları kullanır). */
export const EASING_FUNCTIONS: Record<Exclude<Easing, 'catmullrom' | 'step'>, (x: number) => number> = {
  linear: (x) => x,
  easeInSine: (x) => 1 - Math.cos((x * PI) / 2),
  easeOutSine: (x) => Math.sin((x * PI) / 2),
  easeInOutSine: (x) => -(Math.cos(PI * x) - 1) / 2,
  easeInQuad: (x) => x * x,
  easeOutQuad: (x) => 1 - (1 - x) * (1 - x),
  easeInOutQuad: (x) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2),
  easeInCubic: (x) => x ** 3,
  easeOutCubic: (x) => 1 - (1 - x) ** 3,
  easeInOutCubic: (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2),
  easeInBack: (x) => c3 * x ** 3 - c1 * x * x,
  easeOutBack: (x) => 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2,
  easeInOutBack: (x) =>
    x < 0.5 ? ((2 * x) ** 2 * ((c2 + 1) * 2 * x - c2)) / 2 : ((2 * x - 2) ** 2 * ((c2 + 1) * (x * 2 - 2) + c2) + 2) / 2,
  easeOutBounce: bounceOut,
  easeOutElastic: (x) => (x === 0 ? 0 : x === 1 ? 1 : 2 ** (-10 * x) * Math.sin(((x * 10 - 0.75) * 2 * PI) / 3) + 1),
};

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

/** Kanalın t anındaki değeri. Kareler zamana göre sıralı olmalı. */
export function evaluateChannel(keys: Keyframe[] | undefined, t: number, fallback: Vec3): Vec3 {
  if (!keys?.length) return fallback;
  if (t <= keys[0].time) return keys[0].value;
  const last = keys[keys.length - 1];
  if (t >= last.time) return last.value;
  let i = 0;
  while (keys[i + 1].time < t) i++;
  const a = keys[i];
  const b = keys[i + 1];
  const span = b.time - a.time;
  const x = span > 0 ? (t - a.time) / span : 1;
  const easing = b.easing ?? 'linear';
  if (easing === 'step') return a.value;
  // GeckoLib: catmullrom sadece işaretli kareye giren geçişte (Blockbench iki uçtan birine bakar)
  if (easing === 'catmullrom') {
    const p0 = keys[i - 1]?.value ?? a.value;
    const p3 = keys[i + 2]?.value ?? b.value;
    return [0, 1, 2].map((k) => catmullRom(p0[k], a.value[k], b.value[k], p3[k], x)) as Vec3;
  }
  const e = EASING_FUNCTIONS[easing](x);
  return [0, 1, 2].map((k) => a.value[k] + (b.value[k] - a.value[k]) * e) as Vec3;
}

/** Animasyon zamanı: loop'ta başa sarar, diğerlerinde sona sabitlenir. */
export function animationTime(anim: Animation, t: number): number {
  if (anim.length <= 0) return 0;
  if (anim.loop === 'loop') return ((t % anim.length) + anim.length) % anim.length;
  return Math.min(Math.max(t, 0), anim.length);
}

export function evaluatePose(anim: Animation, t: number): Pose {
  const time = animationTime(anim, t);
  const pose: Pose = {};
  for (const [bone, track] of Object.entries(anim.tracks)) {
    pose[bone] = {
      rotation: evaluateChannel(track.rotation, time, CHANNEL_DEFAULT.rotation),
      position: evaluateChannel(track.position, time, CHANNEL_DEFAULT.position),
      scale: evaluateChannel(track.scale, time, CHANNEL_DEFAULT.scale),
    };
  }
  return pose;
}

/** Bedrock/GeckoLib animasyon değerine çevirme (Blockbench ile ölçülerek doğrulandı). */
export function toBedrockValue(channel: Channel, v: Vec3): Vec3 {
  // 0 - v: -0 üretmez
  if (channel === 'rotation') return [0 - v[0], 0 - v[1], v[2]];
  if (channel === 'position') return [0 - v[0], v[1], v[2]];
  return v;
}

/** Film şeridi ızgarası: kareler yatay (4:3) hücrelere dizilir. Sunucu ve izleyici aynı düzeni kullanır. */
export function frameGrid(frames: number): { cols: number; rows: number } {
  const cols = frames <= 4 ? frames : frames <= 6 ? 3 : 4;
  return { cols, rows: Math.ceil(frames / cols) };
}
