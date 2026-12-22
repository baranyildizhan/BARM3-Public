import {
  cubeTexelSize,
  FACES,
  faceTexelSize,
  FORMATS,
  type Cube,
  type FaceName,
  type Project,
  type UV,
} from '@barm3/shared';

import { createComposer } from './compose.js';

export type { UV };

export interface CubeUV {
  /** box UV modunda doku üzerindeki sol üst köşe */
  uvOffset?: [number, number];
  /** Doku üzerinde boyutu olan yüzler (Blockbench semantiği: [u1,v1] yüzün sol-üst köşesi) */
  faces: Partial<Record<FaceName, UV>>;
}

export interface Atlas {
  width: number;
  height: number;
  rgba: Uint8Array;
  cubes: Map<string, CubeUV>;
}

export { cubeTexelSize };

/**
 * Blockbench / Bedrock box UV yerleşimi (uv ofsetine göre), Blockbench'in yüz UV dizileriyle birebir:
 * up ve down yüzleri yatayda (up ayrıca dikeyde) çevrilmiştir.
 */
export function boxUvFaces(u: number, v: number, w: number, h: number, d: number): Record<FaceName, UV> {
  return {
    east: [u, v + d, u + d, v + d + h],
    north: [u + d, v + d, u + d + w, v + d + h],
    west: [u + d + w, v + d, u + 2 * d + w, v + d + h],
    south: [u + 2 * d + w, v + d, u + 2 * d + 2 * w, v + d + h],
    up: [u + d + w, v + d, u + d, v],
    down: [u + d + 2 * w, v, u + d + w, v + d],
  };
}

export function perFaceSize(face: FaceName, w: number, h: number, d: number): [number, number] {
  if (face === 'north' || face === 'south') return [w, h];
  if (face === 'east' || face === 'west') return [d, h];
  return [w, d];
}

const area = (uv: UV) => Math.abs(uv[2] - uv[0]) * Math.abs(uv[3] - uv[1]);

/** Yüz pikseli (c, r) → doku pikseli; UV dizisindeki çevirmeleri hesaba katar. */
export function texelOf(uv: UV, cols: number, rows: number, c: number, r: number): [number, number] {
  return [Math.floor(uv[0] + ((c + 0.5) * (uv[2] - uv[0])) / cols), Math.floor(uv[1] + ((r + 0.5) * (uv[3] - uv[1])) / rows)];
}

interface Rect {
  key: string;
  w: number;
  h: number;
  x?: number;
  y?: number;
}

/** Raf (shelf) paketleme. Yükseklik sırasına göre dizer, verilen genişliğe sığdırır. */
function shelfPack(rects: Rect[], width: number): number {
  let x = 0;
  let y = 0;
  let shelfH = 0;
  for (const r of rects) {
    if (x + r.w > width) {
      x = 0;
      y += shelfH;
      shelfH = 0;
    }
    r.x = x;
    r.y = y;
    x += r.w;
    shelfH = Math.max(shelfH, r.h);
  }
  return y + shelfH;
}

const pow2 = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(1, n)));

function pack(rects: Rect[], square: boolean): { width: number; height: number } {
  rects.sort((a, b) => b.h - a.h || b.w - a.w);
  const maxW = Math.max(16, ...rects.map((r) => r.w));
  let best: { width: number; height: number; area: number } | null = null;
  for (let width = pow2(maxW); width <= 4096; width *= 2) {
    const used = shelfPack(rects, width);
    let height = Math.max(16, pow2(used));
    let w = width;
    if (square) w = height = Math.max(width, height);
    const a = w * height;
    // kare olmayan dokularda en/boy oranı 2'yi aşmasın
    if (!square && height > width * 2) continue;
    if (!best || a < best.area) best = { width: w, height, area: a };
    if (height <= width) break;
  }
  if (!best) throw new Error('Doku atlası paketlenemedi');
  shelfPack(rects, best.width); // seçilen genişlikle koordinatları yeniden hesapla
  return best;
}

export function buildAtlas(project: Project): Atlas {
  const rules = FORMATS[project.type];
  const rects: Rect[] = [];
  const sizes = new Map<string, [number, number, number]>();
  for (const cube of project.cubes) {
    const [w, h, d] = cubeTexelSize(cube);
    sizes.set(cube.id, [w, h, d]);
    if (rules.uvMode === 'box') {
      const rw = 2 * (d + w);
      const rh = d + h;
      if (rw > 0 && rh > 0) rects.push({ key: cube.id, w: rw, h: rh });
    } else {
      for (const face of FACES) {
        const [fw, fh] = perFaceSize(face, w, h, d);
        if (fw > 0 && fh > 0) rects.push({ key: `${cube.id}:${face}`, w: fw, h: fh });
      }
    }
  }
  const { width, height } = pack(rects, rules.squareTexture);
  const placed = new Map(rects.map((r) => [r.key, r]));
  const rgba = new Uint8Array(width * height * 4);
  const cubes = new Map<string, CubeUV>();
  const composer = createComposer(project);
  const setPx = (x: number, y: number, c: [number, number, number]) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = (y * width + x) * 4;
    rgba[i] = c[0];
    rgba[i + 1] = c[1];
    rgba[i + 2] = c[2];
    rgba[i + 3] = 255;
  };
  const paintFace = (cube: Cube, face: FaceName, uv: UV) => {
    const [cols, rows] = faceTexelSize(cube, face);
    const px = composer.face(cube, face);
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const [x, y] = texelOf(uv, cols, rows, c, r);
        setPx(x, y, px[r][c]);
      }
  };

  for (const cube of project.cubes) {
    const [w, h, d] = sizes.get(cube.id)!;
    const faces: Partial<Record<FaceName, UV>> = {};
    if (rules.uvMode === 'box') {
      const r = placed.get(cube.id);
      const u = r?.x ?? 0;
      const v = r?.y ?? 0;
      const all = boxUvFaces(u, v, w, h, d);
      for (const face of FACES) {
        if (area(all[face]) === 0) continue;
        faces[face] = all[face];
        if (r) paintFace(cube, face, all[face]);
      }
      cubes.set(cube.id, { uvOffset: [u, v], faces });
    } else {
      for (const face of FACES) {
        const r = placed.get(`${cube.id}:${face}`);
        if (!r) continue;
        const uv: UV = [r.x!, r.y!, r.x! + r.w, r.y! + r.h];
        faces[face] = uv;
        paintFace(cube, face, uv);
      }
      cubes.set(cube.id, { faces });
    }
  }
  return { width, height, rgba, cubes };
}
