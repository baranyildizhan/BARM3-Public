import { Box3, Matrix4, Vector3 } from 'three';
import { cubeMatrix, facePixelPoint, faceTexelSize, FACE_NORMALS, type Cube, type FaceName, type Project } from '@barm3/shared';

export interface Shading {
  /** Pikselin parlaklık çarpanı (1 = değişmez) */
  factor(cube: Cube, face: FaceName, c: number, r: number): number;
}

interface Prepared {
  cube: Cube;
  matrix: Matrix4;
  inverse: Matrix4;
  min: Vector3;
  max: Vector3;
  world: Box3;
}

const AO_RADIUS = 6;

/** Yarım küre örnek yönleri (normal etrafında, yerel çerçevede): [yatay açı, yükseklik açısı] */
const SAMPLES: Array<[number, number]> = [[0, 90]];
for (let i = 0; i < 8; i++) SAMPLES.push([i * 45, 30]);
for (let i = 0; i < 4; i++) SAMPLES.push([i * 90 + 45, 60]);

function geometryKey(project: Project): string {
  return JSON.stringify([
    project.bones.map((b) => [b.name, b.parent, b.pivot, b.rotation]),
    project.cubes.map((c) => [c.id, c.bone, c.from, c.to, c.rotation, c.origin, c.inflate]),
  ]);
}

/** Son hesaplanan ortam gölgesi (geometri değişmedikçe yeniden kullanılır; boyama gölgeyi etkilemez). */
let aoCache: { key: string; faces: Map<string, Float32Array> } | null = null;

function rayHitsBox(o: Vector3, d: Vector3, min: Vector3, max: Vector3, maxT: number): number | null {
  let t0 = 0;
  let t1 = maxT;
  for (const axis of ['x', 'y', 'z'] as const) {
    const inv = 1 / d[axis];
    let tn = (min[axis] - o[axis]) * inv;
    let tf = (max[axis] - o[axis]) * inv;
    if (tn > tf) [tn, tf] = [tf, tn];
    t0 = Math.max(t0, tn);
    t1 = Math.min(t1, tf);
    if (t0 > t1) return null;
  }
  return t0;
}

/**
 * Dokuya işlenen gölge: ortam gölgesi (başka küplere çarpan ışınlar), yön ışığı ve kenar vurgusu.
 * Dinlenme pozunda hesaplanır (oyunda doku pozdan bağımsızdır).
 */
export function buildShading(project: Project): Shading | null {
  const s = project.shading;
  if (!s?.enabled) return null;
  const prepared = new Map<string, Prepared>();
  for (const cube of project.cubes) {
    const matrix = cubeMatrix(project, cube);
    const inf = cube.inflate ?? 0;
    const min = new Vector3(...cube.from.map((v, i) => Math.min(v, cube.to[i]) - inf));
    const max = new Vector3(...cube.to.map((v, i) => Math.max(v, cube.from[i]) + inf));
    prepared.set(cube.id, { cube, matrix, inverse: matrix.clone().invert(), min, max, world: new Box3(min.clone(), max.clone()).applyMatrix4(matrix) });
  }
  const key = geometryKey(project);
  if (aoCache?.key !== key) aoCache = { key, faces: new Map() };
  const cache = aoCache;
  const all = [...prepared.values()];

  const occlusion = (p: Vector3, n: Vector3, selfId: string): number => {
    const near = all.filter((q) => q.cube.id !== selfId && q.world.distanceToPoint(p) <= AO_RADIUS);
    if (!near.length) return 0;
    const t1 = Math.abs(n.y) < 0.9 ? new Vector3(0, 1, 0).cross(n).normalize() : new Vector3(1, 0, 0).cross(n).normalize();
    const t2 = n.clone().cross(t1);
    const origin = p.clone().addScaledVector(n, 0.01);
    let total = 0;
    let occluded = 0;
    const o = new Vector3();
    const d = new Vector3();
    for (const [az, el] of SAMPLES) {
      const a = (az * Math.PI) / 180;
      const e = (el * Math.PI) / 180;
      const dir = t1.clone().multiplyScalar(Math.cos(e) * Math.cos(a)).addScaledVector(t2, Math.cos(e) * Math.sin(a)).addScaledVector(n, Math.sin(e));
      const w = Math.sin(e);
      total += w;
      let best: number | null = null;
      for (const q of near) {
        o.copy(origin).applyMatrix4(q.inverse);
        d.copy(dir).transformDirection(q.inverse);
        const t = rayHitsBox(o, d, q.min, q.max, AO_RADIUS);
        if (t !== null && (best === null || t < best)) best = t;
      }
      if (best !== null) occluded += w * (1 - best / AO_RADIUS);
    }
    return occluded / total;
  };

  const aoFace = (cube: Cube, face: FaceName): Float32Array => {
    const k = `${cube.id}:${face}`;
    let arr = cache.faces.get(k);
    if (arr) return arr;
    const [cols, rows] = faceTexelSize(cube, face);
    arr = new Float32Array(cols * rows);
    const q = prepared.get(cube.id)!;
    const n = new Vector3(...FACE_NORMALS[face]).transformDirection(q.matrix);
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const p = new Vector3(...facePixelPoint(cube, face, c, r)).applyMatrix4(q.matrix);
        arr[r * cols + c] = occlusion(p, n, cube.id);
      }
    cache.faces.set(k, arr);
    return arr;
  };

  const normals = new Map<string, Vector3>();
  return {
    factor(cube, face, c, r) {
      const q = prepared.get(cube.id);
      if (!q) return 1;
      const nk = `${cube.id}:${face}`;
      let n = normals.get(nk);
      if (!n) {
        n = new Vector3(...FACE_NORMALS[face]).transformDirection(q.matrix);
        normals.set(nk, n);
      }
      const [cols, rows] = faceTexelSize(cube, face);
      let f = 1;
      if (s.ao > 0) f *= 1 - s.ao * 0.6 * aoFace(cube, face)[r * cols + c];
      if (s.light > 0) {
        f *= 1 + s.light * (n.y > 0 ? 0.08 * n.y : 0.3 * n.y);
        if (Math.abs(n.y) < 0.5) f *= 1 + s.light * 0.1 * (0.5 - (r + 0.5) / rows);
      }
      if (s.edges > 0) {
        if (Math.abs(n.y) < 0.5) {
          if (r === 0) f *= 1 + s.edges * 0.14;
          else if (r === rows - 1) f *= 1 - s.edges * 0.12;
        } else if (n.y > 0.5 && (r === 0 || c === 0 || r === rows - 1 || c === cols - 1)) f *= 1 + s.edges * 0.07;
      }
      return f;
    },
  };
}
