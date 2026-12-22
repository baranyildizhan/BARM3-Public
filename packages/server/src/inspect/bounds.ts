import { Vector3 } from 'three';
import { cubeMatrix, type Project, type Vec3 } from '@barm3/shared';

/** Tüm küplerin (dönüşler dahil) model uzayındaki sınır kutusu. */
export function modelBounds(project: Project, cubeIds?: Set<string>): { from: Vec3; to: Vec3 } | null {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let any = false;
  for (const cube of project.cubes) {
    if (cubeIds && !cubeIds.has(cube.id)) continue;
    any = true;
    const m = cubeMatrix(project, cube);
    const inf = cube.inflate ?? 0;
    for (let i = 0; i < 8; i++) {
      const p = new Vector3(
        i & 1 ? cube.to[0] + inf : cube.from[0] - inf,
        i & 2 ? cube.to[1] + inf : cube.from[1] - inf,
        i & 4 ? cube.to[2] + inf : cube.from[2] - inf,
      ).applyMatrix4(m);
      const arr = [p.x, p.y, p.z];
      for (let a = 0; a < 3; a++) {
        min[a] = Math.min(min[a], arr[a]);
        max[a] = Math.max(max[a], arr[a]);
      }
    }
  }
  if (!any) return null;
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return { from: min.map(r) as Vec3, to: max.map(r) as Vec3 };
}
