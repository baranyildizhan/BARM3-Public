import type { Vec3 } from '@barm3/shared';

export interface Box {
  from: Vec3;
  to: Vec3;
}

export function normalizeBox(from: Vec3, to: Vec3): Box {
  return {
    from: [Math.min(from[0], to[0]), Math.min(from[1], to[1]), Math.min(from[2], to[2])],
    to: [Math.max(from[0], to[0]), Math.max(from[1], to[1]), Math.max(from[2], to[2])],
  };
}

/** Hacim olarak kesişiyorlar mı (sadece yüzeyden değmek sayılmaz). */
export function boxesOverlap(a: Box, b: Box): boolean {
  for (let i = 0; i < 3; i++) {
    if (a.to[i] <= b.from[i] || b.to[i] <= a.from[i]) return false;
  }
  return true;
}

export function boxContains(outer: Box, inner: Box): boolean {
  for (let i = 0; i < 3; i++) {
    if (inner.from[i] < outer.from[i] || inner.to[i] > outer.to[i]) return false;
  }
  return true;
}

/** a - b: a'nın b dışında kalan kısmını en fazla 6 kutu olarak döndürür. */
export function subtractBox(a: Box, b: Box): Box[] {
  if (!boxesOverlap(a, b)) return [a];
  const pieces: Box[] = [];
  const cur: Box = { from: [...a.from] as Vec3, to: [...a.to] as Vec3 };
  for (let axis = 0; axis < 3; axis++) {
    if (cur.from[axis] < b.from[axis]) {
      const piece: Box = { from: [...cur.from] as Vec3, to: [...cur.to] as Vec3 };
      piece.to[axis] = b.from[axis];
      pieces.push(piece);
      cur.from[axis] = b.from[axis];
    }
    if (cur.to[axis] > b.to[axis]) {
      const piece: Box = { from: [...cur.from] as Vec3, to: [...cur.to] as Vec3 };
      piece.from[axis] = b.to[axis];
      pieces.push(piece);
      cur.to[axis] = b.to[axis];
    }
  }
  return pieces;
}

export function boxVolume(b: Box): number {
  return (b.to[0] - b.from[0]) * (b.to[1] - b.from[1]) * (b.to[2] - b.from[2]);
}
