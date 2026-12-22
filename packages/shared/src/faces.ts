import type { Cube, FaceName, Vec3 } from './types.js';

export const FACE_NORMALS: Record<FaceName, Vec3> = {
  north: [0, 0, -1],
  south: [0, 0, 1],
  east: [1, 0, 0],
  west: [-1, 0, 0],
  up: [0, 1, 0],
  down: [0, -1, 0],
};

/**
 * Yüze dışarıdan bakarken sol-üst, sağ-üst ve sol-alt köşeler (0 = from, 1 = to).
 * Minecraft Java varsayılan UV yönleriyle aynıdır.
 */
export const FACE_CORNERS: Record<FaceName, { tl: Vec3; tr: Vec3; bl: Vec3 }> = {
  north: { tl: [1, 1, 0], tr: [0, 1, 0], bl: [1, 0, 0] },
  south: { tl: [0, 1, 1], tr: [1, 1, 1], bl: [0, 0, 1] },
  west: { tl: [0, 1, 0], tr: [0, 1, 1], bl: [0, 0, 0] },
  east: { tl: [1, 1, 1], tr: [1, 1, 0], bl: [1, 0, 1] },
  up: { tl: [0, 1, 0], tr: [1, 1, 0], bl: [0, 1, 1] },
  down: { tl: [0, 0, 1], tr: [1, 0, 1], bl: [0, 0, 0] },
};

/** Doku yoğunluğu: birim başına 1 texel (vanilla Minecraft ile aynı). */
export const texelCount = (v: number) => Math.max(0, Math.ceil(Math.abs(v) - 1e-6));

export function cubeTexelSize(cube: Pick<Cube, 'from' | 'to'>): [number, number, number] {
  return [texelCount(cube.to[0] - cube.from[0]), texelCount(cube.to[1] - cube.from[1]), texelCount(cube.to[2] - cube.from[2])];
}

/** Yüzün piksel boyutu [sütun, satır]. */
export function faceTexelSize(cube: Pick<Cube, 'from' | 'to'>, face: FaceName): [number, number] {
  const [w, h, d] = cubeTexelSize(cube);
  if (face === 'north' || face === 'south') return [w, h];
  if (face === 'east' || face === 'west') return [d, h];
  return [w, d];
}

function corner(cube: Pick<Cube, 'from' | 'to'>, c: Vec3): Vec3 {
  return [0, 1, 2].map((i) => (c[i] ? cube.to[i] : cube.from[i])) as Vec3;
}

/** Yüz pikselinin (sütun c, satır r) merkezinin 3B konumu (küp yerel uzayında). */
export function facePixelPoint(cube: Pick<Cube, 'from' | 'to'>, face: FaceName, c: number, r: number): Vec3 {
  const { tl, tr, bl } = FACE_CORNERS[face];
  const [cols, rows] = faceTexelSize(cube, face);
  const p0 = corner(cube, tl);
  const pu = corner(cube, tr);
  const pv = corner(cube, bl);
  const a = (c + 0.5) / cols;
  const b = (r + 0.5) / rows;
  return [0, 1, 2].map((i) => p0[i] + (pu[i] - p0[i]) * a + (pv[i] - p0[i]) * b) as Vec3;
}

/** 3B nokta yüzün düzlemindeyse hangi piksele düştüğünü döndürür, değilse null. */
export function pointToFacePixel(cube: Pick<Cube, 'from' | 'to'>, face: FaceName, p: Vec3, eps = 1e-6): [number, number] | null {
  const { tl, tr, bl } = FACE_CORNERS[face];
  const [cols, rows] = faceTexelSize(cube, face);
  const p0 = corner(cube, tl);
  const pu = corner(cube, tr);
  const pv = corner(cube, bl);
  const n = FACE_NORMALS[face];
  const axis = n.findIndex((v) => v !== 0);
  if (Math.abs(p[axis] - p0[axis]) > eps) return null;
  const du = [0, 1, 2].map((i) => pu[i] - p0[i]);
  const dv = [0, 1, 2].map((i) => pv[i] - p0[i]);
  const lu = du.reduce((s, v) => s + v * v, 0);
  const lv = dv.reduce((s, v) => s + v * v, 0);
  if (!lu || !lv) return null;
  const a = [0, 1, 2].reduce((s, i) => s + (p[i] - p0[i]) * du[i], 0) / lu;
  const b = [0, 1, 2].reduce((s, i) => s + (p[i] - p0[i]) * dv[i], 0) / lv;
  if (a < -eps || a > 1 + eps || b < -eps || b > 1 + eps) return null;
  return [Math.min(cols - 1, Math.max(0, Math.floor(a * cols))), Math.min(rows - 1, Math.max(0, Math.floor(b * rows)))];
}

export function faceFromNormal(n: Vec3): FaceName | null {
  const v = n.map(Math.round);
  return (Object.keys(FACE_NORMALS) as FaceName[]).find((f) => FACE_NORMALS[f].every((c, i) => c === v[i])) ?? null;
}

export function emptyPixels(cols: number, rows: number): (string | null)[][] {
  return Array.from({ length: rows }, () => Array.from({ length: cols }, () => null));
}
