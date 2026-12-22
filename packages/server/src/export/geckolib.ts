import { CHANNELS, isRotated, toBedrockValue, type Keyframe, type Project, type Vec3 } from '@barm3/shared';
import type { Atlas } from '../texture/atlas.js';
import { modelBounds } from '../inspect/bounds.js';

const r3 = (v: number) => Math.round(v * 10000) / 10000;
const vec = (v: Vec3): Vec3 => [r3(v[0]), r3(v[1]), r3(v[2])];

/**
 * GeckoLib 5 (Bedrock 1.12.0 geometri formatı). Blockbench'in Bedrock dışa aktarımıyla aynı dönüşüm:
 * X ekseni ters çevrilir, dönüşlerde X ve Y işaret değiştirir.
 */
export function buildGeoJson(project: Project, atlas: Atlas): object {
  const bones = project.bones.map((bone) => {
    const cubes = project.cubes
      .filter((c) => c.bone === bone.name)
      .map((c) => {
        const out: Record<string, unknown> = {
          origin: vec([-c.to[0], c.from[1], c.from[2]]),
          size: vec([c.to[0] - c.from[0], c.to[1] - c.from[1], c.to[2] - c.from[2]]),
          uv: atlas.cubes.get(c.id)!.uvOffset ?? [0, 0],
        };
        if (c.inflate) out.inflate = c.inflate;
        if (isRotated(c.rotation)) {
          const o = c.origin ?? [(c.from[0] + c.to[0]) / 2, (c.from[1] + c.to[1]) / 2, (c.from[2] + c.to[2]) / 2];
          out.pivot = vec([-o[0], o[1], o[2]]);
          out.rotation = vec([-c.rotation![0], -c.rotation![1], c.rotation![2]]);
        }
        return out;
      });
    const out: Record<string, unknown> = { name: bone.name };
    if (bone.parent) out.parent = bone.parent;
    out.pivot = vec([-bone.pivot[0], bone.pivot[1], bone.pivot[2]]);
    if (isRotated(bone.rotation)) out.rotation = vec([-bone.rotation[0], -bone.rotation[1], bone.rotation[2]]);
    if (cubes.length) out.cubes = cubes;
    return out;
  });

  const b = modelBounds(project);
  const extent = b ? Math.max(Math.abs(b.from[0]), Math.abs(b.to[0]), Math.abs(b.from[2]), Math.abs(b.to[2])) : 8;
  const top = b ? Math.max(b.to[1], 16) : 16;
  return {
    format_version: '1.12.0',
    'minecraft:geometry': [
      {
        description: {
          identifier: `geometry.${project.name}`,
          texture_width: atlas.width,
          texture_height: atlas.height,
          visible_bounds_width: Math.ceil((extent * 2) / 16) + 1,
          visible_bounds_height: Math.ceil(top / 16) + 1,
          visible_bounds_offset: [0, r3(top / 32), 0],
        },
        bones,
      },
    ],
  };
}

/** Blockbench gibi her zaman ondalıklı ("1.0"): tam sayı görünümlü anahtarlar JSON nesnesinde başa dizilip sırayı bozar. */
const timeKey = (t: number) => {
  const s = String(Math.round(t * 10000) / 10000);
  return s.includes('.') ? s : `${s}.0`;
};

/**
 * GeckoLib/Bedrock anahtar kare biçimi: düz dizi, easing'li "vector", catmullrom için "post" + lerp_mode.
 * step: GeckoLib'in "step" easing'i kademeli ara değer verdiği için Bedrock pre/post ile anında atlama yazılır.
 */
function keyframeJson(k: Keyframe, v: Vec3, prev: Vec3 | undefined): unknown {
  if (k.easing === 'step') return prev ? { pre: prev, post: v } : v;
  if (k.easing === 'catmullrom') return { post: v, lerp_mode: 'catmullrom' };
  if (k.easing && k.easing !== 'linear') return { vector: v, easing: k.easing };
  return v;
}

/** GeckoLib 5 animation.json (Bedrock 1.8.0). Anahtarlar animation.<model>.<ad>. */
export function buildAnimationJson(project: Project): object {
  const animations: Record<string, unknown> = {};
  for (const anim of project.animations ?? []) {
    const bones: Record<string, Record<string, unknown>> = {};
    for (const [bone, track] of Object.entries(anim.tracks)) {
      for (const ch of CHANNELS) {
        const keys = track[ch];
        if (!keys?.length) continue;
        const out: Record<string, unknown> = {};
        keys.forEach((k, i) => {
          const prev = keys[i - 1] ? vec(toBedrockValue(ch, keys[i - 1].value)) : undefined;
          out[timeKey(k.time)] = keyframeJson(k, vec(toBedrockValue(ch, k.value)), prev);
        });
        (bones[bone] ??= {})[ch] = out;
      }
    }
    const entry: Record<string, unknown> = {};
    if (anim.loop === 'loop') entry.loop = true;
    else if (anim.loop === 'hold') entry.loop = 'hold_on_last_frame';
    entry.animation_length = anim.length;
    entry.bones = bones;
    animations[`animation.${project.name}.${anim.name}`] = entry;
  }
  return { format_version: '1.8.0', animations };
}
