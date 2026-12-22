import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  CHANNEL_DEFAULT,
  CHANNELS,
  EASINGS,
  evaluateChannel,
  FORMATS,
  type Animation,
  type Channel,
  type Keyframe,
  type Project,
  type Vec3,
} from '@barm3/shared';
import { fmt, getBone, UserError } from '../store.js';
import { axis, defineTool, vec3, type ToolContext } from './common.js';

const EPS = 1e-6;
const animName = z.string().regex(/^[a-z0-9_.]+$/, 'Animasyon adı: küçük harf, rakam, _ .');

export function animationKey(project: Project, name: string) {
  return `animation.${project.name}.${name}`;
}

export function getAnimation(p: Project, name: string): Animation {
  const a = p.animations?.find((x) => x.name === name);
  if (!a) throw new UserError(`Animasyon yok: "${name}". Mevcut: ${(p.animations ?? []).map((x) => x.name).join(', ') || '(yok)'}`);
  return a;
}

function requireGecko(p: Project) {
  if (!FORMATS[p.type].boneTransforms) throw new UserError('Animasyonlar sadece GeckoLib türlerinde (geckolib_entity, geckolib_item) desteklenir.');
}

/** Anahtar kareyi ekler/günceller; aynı zamanda kare varsa üzerine yazar. axisMask verilirse sadece o eksen(ler). */
function upsertKey(keys: Keyframe[], time: number, value: Vec3, easing: Keyframe['easing'], axisMask?: boolean[], base?: Vec3) {
  const existing = keys.find((k) => Math.abs(k.time - time) < EPS);
  if (existing) {
    existing.value = existing.value.map((v, i) => (!axisMask || axisMask[i] ? value[i] : v)) as Vec3;
    if (easing) existing.easing = easing;
    return;
  }
  const v = axisMask && base ? (base.map((b, i) => (axisMask[i] ? value[i] : b)) as Vec3) : value;
  const k: Keyframe = { time, value: v };
  if (easing && easing !== 'linear') k.easing = easing;
  keys.push(k);
  keys.sort((a, b) => a.time - b.time);
}

const r4 = (n: number) => Math.round(n * 10000) / 10000;

export function describeAnimation(p: Project, a: Animation, verbose: boolean): string {
  const lines = [`${a.name} (${animationKey(p, a.name)}): ${a.length}s, ${a.loop}`];
  for (const [bone, track] of Object.entries(a.tracks)) {
    for (const ch of CHANNELS) {
      const keys = track[ch];
      if (!keys?.length) continue;
      if (verbose) {
        lines.push(`  ${bone}.${ch}: ` + keys.map((k) => `${r4(k.time)}s ${fmt(k.value)}${k.easing ? ` ${k.easing}` : ''}`).join(' | '));
      } else {
        lines.push(`  ${bone}.${ch}: ${keys.length} kare`);
      }
    }
  }
  if (lines.length === 1) lines.push('  (anahtar kare yok)');
  return lines.join('\n');
}

export function registerAnimationTools(server: McpServer, ctx: ToolContext) {
  const { store } = ctx;

  defineTool(
    server,
    ctx,
    'create_animation',
    'GeckoLib animasyonu oluşturur (ör. walk, idle, attack). Dışa aktarımda anahtarı animation.<model>.<ad> olur; Java tarafında RawAnimation.begin().thenLoop("animation.<model>.walk") ile çağrılır.',
    {
      name: animName,
      length: z.number().positive().max(120).describe('saniye'),
      loop: z.enum(['once', 'loop', 'hold']).optional().describe('loop (varsayılan) | once | hold (son karede kal)'),
    },
    ({ name, length, loop }) => {
      store.mutate('create_animation', (p) => {
        requireGecko(p);
        p.animations ??= [];
        if (p.animations.some((a) => a.name === name)) throw new UserError(`Animasyon zaten var: ${name}`);
        p.animations.push({ name, length, loop: loop ?? 'loop', tracks: {} });
      });
      return { text: `Animasyon "${name}" oluşturuldu (${length}s, ${loop ?? 'loop'}).` };
    },
  );

  defineTool(
    server,
    ctx,
    'edit_animation',
    'Animasyonun adını, uzunluğunu veya döngü türünü değiştirir. Uzunluk kısalırsa dışarıda kalan kareler silinir; scaleKeys=true ise kareler yeni uzunluğa orantılı taşınır.',
    {
      name: z.string(),
      rename: animName.optional(),
      length: z.number().positive().max(120).optional(),
      loop: z.enum(['once', 'loop', 'hold']).optional(),
      scaleKeys: z.boolean().optional(),
    },
    ({ name, rename, length, loop, scaleKeys }) => {
      let dropped = 0;
      store.mutate('edit_animation', (p) => {
        const a = getAnimation(p, name);
        if (rename && rename !== name) {
          if (p.animations!.some((x) => x.name === rename)) throw new UserError(`Animasyon zaten var: ${rename}`);
          a.name = rename;
        }
        if (loop) a.loop = loop;
        if (length !== undefined && length !== a.length) {
          const f = length / a.length;
          for (const track of Object.values(a.tracks))
            for (const ch of CHANNELS) {
              const keys = track[ch];
              if (!keys) continue;
              if (scaleKeys) for (const k of keys) k.time = r4(k.time * f);
              else {
                const before = keys.length;
                track[ch] = keys.filter((k) => k.time <= length + EPS);
                dropped += before - track[ch]!.length;
              }
            }
          a.length = length;
        }
      });
      return { text: `Animasyon "${rename ?? name}" güncellendi.${dropped ? ` ${dropped} kare süre dışında kaldığı için silindi.` : ''}` };
    },
  );

  defineTool(server, ctx, 'delete_animation', 'Animasyonu siler.', { name: z.string() }, ({ name }) => {
    store.mutate('delete_animation', (p) => {
      getAnimation(p, name);
      p.animations = p.animations!.filter((a) => a.name !== name);
      if (!p.animations.length) delete p.animations;
    });
    return { text: `Animasyon "${name}" silindi.` };
  });

  defineTool(
    server,
    ctx,
    'set_keyframes',
    [
      'Anahtar kareleri toplu ekler/günceller (aynı zamanda kare varsa üzerine yazar).',
      'value modelin koordinat kuralındadır (create_bone dönüşüyle aynı, derece): rotation dinlenme pozuna EKLENİR; position birim cinsinden ofset; scale çarpan (1 = değişmez).',
      'Dönüş yönleri (sağ el kuralı): +X dönüşü kemiğin aşağı sarkan ucunu öne (-Z, north) doğru kaldırır; +Z dönüşü yukarı bakan ucu -X yönüne yatırır.',
      'easing bir önceki kareden BU kareye geçişi belirler: linear (varsayılan), catmullrom (komşu karelerden geçen yumuşak eğri), step (önceki değer korunur, bu karede anında atlar), easeInOutSine, easeOutBack, easeOutBounce...',
    ].join('\n'),
    {
      animation: z.string(),
      keyframes: z
        .array(
          z.object({
            bone: z.string(),
            channel: z.enum(CHANNELS),
            time: z.number().min(0).describe('saniye'),
            value: vec3,
            easing: z.enum(EASINGS).optional(),
          }),
        )
        .min(1)
        .max(1000),
    },
    ({ animation, keyframes }) => {
      store.mutate('set_keyframes', (p) => {
        const a = getAnimation(p, animation);
        for (const kf of keyframes) {
          getBone(p, kf.bone);
          if (kf.time > a.length + EPS) throw new UserError(`${kf.bone}.${kf.channel}: zaman ${kf.time}s animasyon uzunluğunu (${a.length}s) aşıyor.`);
          const track = (a.tracks[kf.bone] ??= {});
          upsertKey((track[kf.channel] ??= []), r4(kf.time), kf.value, kf.easing);
        }
      });
      return { text: `${keyframes.length} anahtar kare yazıldı.\n${describeAnimation(store.project, getAnimation(store.project, animation), false)}` };
    },
  );

  defineTool(
    server,
    ctx,
    'add_wave',
    [
      'Bir kemik kanalının tek eksenine sinüs dalgası anahtar kareleri üretir (yürüme, kol sallama, nefes, kuyruk). Döngüler için en hızlı yol.',
      'değer(t) = offset + amplitude * sin(2π (t/period + phase)). Diğer eksenlerdeki mevcut değerler korunur.',
      'Örnek yürüme: leg_left rotation x amplitude 30 phase 0, leg_right phase 0.5, arm_left phase 0.5, arm_right phase 0. period = animasyon uzunluğu (varsayılan) olursa döngü kusursuz kapanır.',
    ].join('\n'),
    {
      animation: z.string(),
      bone: z.string(),
      channel: z.enum(CHANNELS),
      axis,
      amplitude: z.number(),
      offset: z.number().optional().describe('Varsayılan: rotation/position 0, scale 1'),
      period: z.number().positive().optional().describe('saniye, varsayılan animasyon uzunluğu'),
      phase: z.number().optional().describe('0..1 periyot kesri (0.5 = ters faz)'),
      samples: z.number().int().min(2).max(32).optional().describe('Periyot başına kare, varsayılan 8'),
      easing: z.enum(EASINGS).optional().describe('Varsayılan catmullrom'),
    },
    (args) => {
      const n = store.mutate('add_wave', (p) => {
        const a = getAnimation(p, args.animation);
        getBone(p, args.bone);
        const period = args.period ?? a.length;
        const samples = args.samples ?? 8;
        const offset = args.offset ?? (args.channel === 'scale' ? 1 : 0);
        const ai = { x: 0, y: 1, z: 2 }[args.axis];
        const mask = [0, 1, 2].map((i) => i === ai);
        const track = (a.tracks[args.bone] ??= {});
        const keys = (track[args.channel] ??= []);
        const step = period / samples;
        let count = 0;
        for (let k = 0; k * step <= a.length + EPS; k++) {
          const t = r4(Math.min(k * step, a.length));
          const v = r4(offset + args.amplitude * Math.sin(2 * Math.PI * (t / period + (args.phase ?? 0))));
          const value: Vec3 = [0, 0, 0];
          value[ai] = v;
          const base = evaluateChannel(keys, t, CHANNEL_DEFAULT[args.channel as Channel]);
          upsertKey(keys, t, value, args.easing ?? 'catmullrom', mask, base);
          count++;
        }
        return count;
      });
      const note =
        Math.abs((store.project.animations!.find((x) => x.name === args.animation)!.length / (args.period ?? 1)) % 1) > EPS && args.period
          ? '\nNot: animasyon uzunluğu periyodun tam katı değil; döngü dikişsiz kapanmayabilir.'
          : '';
      return { text: `add_wave: ${args.bone}.${args.channel}.${args.axis} için ${n} kare.${note}` };
    },
  );

  defineTool(
    server,
    ctx,
    'clear_keyframes',
    'Anahtar kareleri siler: bone/channel verilmezse hepsi; time verilirse sadece o andaki kare.',
    { animation: z.string(), bone: z.string().optional(), channel: z.enum(CHANNELS).optional(), time: z.number().optional() },
    ({ animation, bone, channel, time }) => {
      let removed = 0;
      store.mutate('clear_keyframes', (p) => {
        const a = getAnimation(p, animation);
        for (const [b, track] of Object.entries(a.tracks)) {
          if (bone && b !== bone) continue;
          for (const ch of CHANNELS) {
            if (channel && ch !== channel) continue;
            const keys = track[ch];
            if (!keys) continue;
            const keep = time === undefined ? [] : keys.filter((k) => Math.abs(k.time - time) > EPS);
            removed += keys.length - keep.length;
            if (keep.length) track[ch] = keep;
            else delete track[ch];
          }
          if (!Object.keys(track).length) delete a.tracks[b];
        }
      });
      return { text: `clear_keyframes: ${removed} kare silindi.` };
    },
  );

  defineTool(
    server,
    ctx,
    'get_animation',
    'Animasyonları listeler; name verilirse tüm anahtar karelerini (zaman, değer, easing) gösterir.',
    { name: z.string().optional() },
    ({ name }) => {
      const p = store.project;
      if (name) return { text: describeAnimation(p, getAnimation(p, name), true) };
      const list = p.animations ?? [];
      return { text: list.length ? list.map((a) => describeAnimation(p, a, false)).join('\n') : 'Animasyon yok.' };
    },
    { readOnly: true, logActivity: false },
  );
}
