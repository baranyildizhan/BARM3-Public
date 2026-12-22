import { faceTexelSize, hexToRgb, resolveColor, type Cube, type FaceName, type Project } from '@barm3/shared';
import { getLayer } from './paint.js';
import { buildShading, type Shading } from './shading.js';

export type RGB = [number, number, number];

/** Palet adı / hex → RGB (önbellekli). Bilinmeyen renk eflatun görünür ki gözden kaçmasın. */
export function colorResolver(project: Project): (color: string) => RGB {
  const cache = new Map<string, RGB>();
  return (color) => {
    let v = cache.get(color);
    if (!v) {
      v = hexToRgb(resolveColor(project.palette, color) ?? '#ff00ff');
      cache.set(color, v);
    }
    return v;
  };
}

export interface Composer {
  /** Yüzün son pikselleri [satır][sütun]: düz renk → malzeme → detay → gölge */
  face(cube: Cube, face: FaceName): RGB[][];
}

/** Rampa üyeliği: renk adı → rampa ve basamak. Parlayan rampalar (glow*, emissive*) gölgelenmez. */
function rampIndex(project: Project): Map<string, { ramp: string[]; index: number; emissive: boolean }> {
  const map = new Map<string, { ramp: string[]; index: number; emissive: boolean }>();
  const entries = Object.entries(project.ramps ?? {}).sort(([a], [b]) => Number(/^(glow|emissive)/.test(a)) - Number(/^(glow|emissive)/.test(b)));
  for (const [name, ramp] of entries) {
    const emissive = /^(glow|emissive)/.test(name);
    ramp.forEach((color, index) => {
      if (!map.has(color)) map.set(color, { ramp, index, emissive });
    });
  }
  return map;
}

/**
 * Gölge çarpanını rampada basamak kaydırmaya çevirir (palet dışı renk üretmez):
 * belirgin kararma -1, güçlü kararma -2, belirgin aydınlanma +1. Sınırlar createComposer'da (derz/taş tonları ayrı kalır).
 */
export function shadeStep(f: number): number {
  if (f < 0.66) return -2;
  if (f < 0.88) return -1;
  if (f >= 1.05) return 1;
  return 0;
}

export function createComposer(project: Project, opts: { shading?: boolean } = {}): Composer {
  const rgb = colorResolver(project);
  const shading: Shading | null = opts.shading === false ? null : buildShading(project);
  const ramps = rampIndex(project);
  return {
    face(cube, face) {
      const [cols, rows] = faceTexelSize(cube, face);
      const baseName = cube.faceColors?.[face] ?? cube.color;
      const material = getLayer(cube, 'material')?.[face];
      const detail = getLayer(cube, 'detail')?.[face];
      const out: RGB[][] = [];
      for (let r = 0; r < rows; r++) {
        const row: RGB[] = [];
        for (let c = 0; c < cols; c++) {
          const name = detail?.[r]?.[c] ?? material?.[r]?.[c] ?? baseName;
          let px = rgb(name);
          if (shading) {
            const f = shading.factor(cube, face, c, r);
            const member = ramps.get(name);
            if (member) {
              const step = member.emissive ? 0 : shadeStep(f);
              if (step) {
                // Gölge tonları birbirine karıştırmaz: 6+ tonlu rampada [0..1] derz, [2..] taş. Taş gölgede derz
                // tonuna inmez (derzle kaynaşıp tek renk olmasın), derz ışıkta taş tonuna çıkmaz.
                const n = member.ramp.length;
                const seam = n >= 6 && member.index <= 1;
                const floor = n >= 6 ? (seam ? 0 : 2) : Math.min(member.index, 1);
                const ceil = seam ? 1 : n - 1;
                px = rgb(member.ramp[Math.max(floor, Math.min(ceil, member.index + step))]);
              }
            } else if (f !== 1) px = [clamp(px[0] * f), clamp(px[1] * f), clamp(px[2] * f)];
          }
          row.push(px);
        }
        out.push(row);
      }
      return out;
    },
  };
}

const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
