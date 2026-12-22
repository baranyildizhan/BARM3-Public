import type { Axis, Cube, Vec3 } from '@barm3/shared';
import { AXIS_INDEX, isRotated } from '@barm3/shared';
import { normalizeBox } from './boxes.js';

/**
 * Voxel hücresi (x,y,z), [x,x+1) x [y,y+1) x [z,z+1) hacmini kaplar.
 * Değer: renk; null = sil.
 */
export type VoxelMap = Map<string, string>;

export const MAX_VOXELS_PER_OP = 250_000;

export function vkey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

export function parseVKey(key: string): Vec3 {
  const [x, y, z] = key.split(',').map(Number);
  return [x, y, z];
}

const isInt = (n: number) => Number.isInteger(n);

/** Bu küp voxel ızgarasına kayıpsız çevrilebilir mi? */
export function isVoxelCompatible(cube: Cube): boolean {
  return (
    cube.from.every(isInt) &&
    cube.to.every(isInt) &&
    !isRotated(cube.rotation) &&
    !cube.inflate &&
    !cube.faceColors &&
    !cube.paint &&
    !cube.material
  );
}

export function rasterizeCube(cube: Pick<Cube, 'from' | 'to' | 'color'>, map: VoxelMap): void {
  const b = normalizeBox(cube.from, cube.to);
  for (let x = b.from[0]; x < b.to[0]; x++)
    for (let y = b.from[1]; y < b.to[1]; y++)
      for (let z = b.from[2]; z < b.to[2]; z++) map.set(vkey(x, y, z), cube.color);
}

export interface MergedBox {
  from: Vec3;
  to: Vec3;
  color: string;
}

/** Aynı renkteki komşu voxelleri büyük kutulara birleştirir (greedy meshing). */
export function greedyMerge(map: VoxelMap): MergedBox[] {
  const cells = [...map.keys()].map(parseVKey);
  cells.sort((a, b) => a[1] - b[1] || a[2] - b[2] || a[0] - b[0]);
  const used = new Set<string>();
  const result: MergedBox[] = [];
  const free = (x: number, y: number, z: number, color: string) => {
    const k = vkey(x, y, z);
    return !used.has(k) && map.get(k) === color;
  };

  for (const [x, y, z] of cells) {
    const k = vkey(x, y, z);
    if (used.has(k)) continue;
    const color = map.get(k)!;

    let x2 = x;
    while (free(x2 + 1, y, z, color)) x2++;

    let z2 = z;
    zLoop: for (;;) {
      for (let xi = x; xi <= x2; xi++) if (!free(xi, y, z2 + 1, color)) break zLoop;
      z2++;
    }

    let y2 = y;
    yLoop: for (;;) {
      for (let xi = x; xi <= x2; xi++)
        for (let zi = z; zi <= z2; zi++) if (!free(xi, y2 + 1, zi, color)) break yLoop;
      y2++;
    }

    for (let xi = x; xi <= x2; xi++)
      for (let yi = y; yi <= y2; yi++) for (let zi = z; zi <= z2; zi++) used.add(vkey(xi, yi, zi));
    result.push({ from: [x, y, z], to: [x2 + 1, y2 + 1, z2 + 1], color });
  }
  return result;
}

// ---- Şekiller: hücre listesi üretir ----

export type Cell = Vec3;

export function boxCells(from: Vec3, to: Vec3, style: 'solid' | 'hollow' | 'frame'): Cell[] {
  const b = normalizeBox(from, to);
  const [x0, y0, z0] = b.from.map(Math.round);
  const [x1, y1, z1] = b.to.map((v) => Math.round(v) - 1);
  const cells: Cell[] = [];
  for (let x = x0; x <= x1; x++)
    for (let y = y0; y <= y1; y++)
      for (let z = z0; z <= z1; z++) {
        const onX = x === x0 || x === x1;
        const onY = y === y0 || y === y1;
        const onZ = z === z0 || z === z1;
        const boundaryCount = Number(onX) + Number(onY) + Number(onZ);
        if (style === 'solid' || (style === 'hollow' && boundaryCount >= 1) || (style === 'frame' && boundaryCount >= 2))
          cells.push([x, y, z]);
      }
  return cells;
}

function radiusVec(r: number | Vec3): Vec3 {
  return typeof r === 'number' ? [r, r, r] : r;
}

/** Merkez köşe koordinatıdır: [0,8,0] iki hücrenin arasıdır. Hücre merkezi elipsoid içindeyse dahil. */
export function sphereCells(center: Vec3, radius: number | Vec3, hollow: boolean, thickness = 1): Cell[] {
  const r = radiusVec(radius);
  const inside = (p: Vec3, rr: Vec3) =>
    rr.every((v) => v > 0) &&
    ((p[0] - center[0]) / rr[0]) ** 2 + ((p[1] - center[1]) / rr[1]) ** 2 + ((p[2] - center[2]) / rr[2]) ** 2 <= 1;
  const inner: Vec3 = [r[0] - thickness, r[1] - thickness, r[2] - thickness];
  const cells: Cell[] = [];
  for (let x = Math.floor(center[0] - r[0]); x <= Math.ceil(center[0] + r[0]); x++)
    for (let y = Math.floor(center[1] - r[1]); y <= Math.ceil(center[1] + r[1]); y++)
      for (let z = Math.floor(center[2] - r[2]); z <= Math.ceil(center[2] + r[2]); z++) {
        const p: Vec3 = [x + 0.5, y + 0.5, z + 0.5];
        if (!inside(p, r)) continue;
        if (hollow && inside(p, inner)) continue;
        cells.push([x, y, z]);
      }
  return cells;
}

/**
 * Silindir/koni: `base` taban merkezi (köşe koordinatı), eksen boyunca `height` kadar uzanır
 * (negatif height ters yöne). Koni tepede `topRadius`'a daralır.
 */
export function cylinderCells(
  base: Vec3,
  radius: number,
  height: number,
  axis: Axis,
  hollow: boolean,
  thickness = 1,
  topRadius = radius,
): Cell[] {
  const a = AXIS_INDEX[axis];
  const [u, v] = [0, 1, 2].filter((i) => i !== a);
  const start = Math.min(base[a], base[a] + height);
  const end = Math.max(base[a], base[a] + height);
  const maxR = Math.max(radius, topRadius);
  const cells: Cell[] = [];
  for (let ia = Math.round(start); ia < Math.round(end); ia++) {
    const t = Math.abs(ia + 0.5 - base[a]) / Math.abs(height || 1);
    const r = radius + (topRadius - radius) * t;
    for (let iu = Math.floor(base[u] - maxR); iu <= Math.ceil(base[u] + maxR); iu++)
      for (let iv = Math.floor(base[v] - maxR); iv <= Math.ceil(base[v] + maxR); iv++) {
        const d = Math.hypot(iu + 0.5 - base[u], iv + 0.5 - base[v]);
        if (d > r) continue;
        if (hollow && d <= r - thickness) continue;
        const cell: Cell = [0, 0, 0];
        cell[a] = ia;
        cell[u] = iu;
        cell[v] = iv;
        cells.push(cell);
      }
  }
  return cells;
}

/** İki hücre arası 3B çizgi (iki uç dahil). thickness > 1 ise küp fırça. */
export function lineCells(from: Vec3, to: Vec3, thickness = 1): Cell[] {
  const steps = Math.max(...[0, 1, 2].map((i) => Math.abs(to[i] - from[i])), 1);
  const set = new Map<string, Cell>();
  const lo = -Math.floor((thickness - 1) / 2);
  const hi = Math.ceil((thickness - 1) / 2);
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const p = [0, 1, 2].map((i) => Math.round(from[i] + (to[i] - from[i]) * t));
    for (let dx = lo; dx <= hi; dx++)
      for (let dy = lo; dy <= hi; dy++)
        for (let dz = lo; dz <= hi; dz++) {
          const c: Cell = [p[0] + dx, p[1] + dy, p[2] + dz];
          set.set(vkey(...c), c);
        }
  }
  return [...set.values()];
}

/**
 * ASCII katman. axis=y: satırlar +z yönünde (ilk satır en küçük z), karakterler +x yönünde.
 * axis=z / axis=x: satırlar yukarıdan aşağı (ilk satır en büyük y); karakterler z için +x, x için +z yönünde.
 * `start`: ilk satırın ilk karakterinin hücresi, katman eksenindeki değer `index`.
 */
export function layerCells(
  axis: Axis,
  index: number,
  start: [number, number],
  rows: string[],
  legend: Record<string, string | null>,
): { cells: Array<{ cell: Cell; color: string | null }>; unknownChars: string[] } {
  const out: Array<{ cell: Cell; color: string | null }> = [];
  const unknown = new Set<string>();
  rows.forEach((row, r) => {
    [...row].forEach((ch, c) => {
      if (!(ch in legend)) {
        if (ch !== '.' && ch !== ' ') unknown.add(ch);
        return;
      }
      let cell: Cell;
      if (axis === 'y') cell = [start[0] + c, index, start[1] + r];
      else if (axis === 'z') cell = [start[0] + c, start[1] - r, index];
      else cell = [index, start[1] - r, start[0] + c];
      out.push({ cell, color: legend[ch] });
    });
  });
  return { cells: out, unknownChars: [...unknown] };
}
