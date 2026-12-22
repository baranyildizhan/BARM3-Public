import { Euler, MathUtils, Matrix4, Vector3 } from 'three';
import type { Bone, Cube, Project, Vec3 } from './types.js';
import type { Pose } from './animation.js';

const DEG = MathUtils.DEG2RAD;

/** Blockbench ile aynı: dereceler, ZYX sırası. */
export function rotationMatrix(rotation: Vec3): Matrix4 {
  return new Matrix4().makeRotationFromEuler(
    new Euler(rotation[0] * DEG, rotation[1] * DEG, rotation[2] * DEG, 'ZYX'),
  );
}

/** pivot etrafında dönüş: T(p) * R * T(-p) */
export function pivotRotation(rotation: Vec3, pivot: Vec3): Matrix4 {
  const p = new Vector3(...pivot);
  return new Matrix4()
    .makeTranslation(p.x, p.y, p.z)
    .multiply(rotationMatrix(rotation))
    .multiply(new Matrix4().makeTranslation(-p.x, -p.y, -p.z));
}

export function cubeCenter(cube: Pick<Cube, 'from' | 'to'>): Vec3 {
  return [
    (cube.from[0] + cube.to[0]) / 2,
    (cube.from[1] + cube.to[1]) / 2,
    (cube.from[2] + cube.to[2]) / 2,
  ];
}

export function isRotated(r?: Vec3): boolean {
  return !!r && (r[0] !== 0 || r[1] !== 0 || r[2] !== 0);
}

/** Kemik zincirinin model uzayındaki dönüşümü (kökten yaprağa). pose verilirse animasyon eklenir. */
export function boneMatrix(project: Project, boneName: string | null, useBoneRotation = true, pose?: Pose): Matrix4 {
  const m = new Matrix4();
  if (!boneName || !useBoneRotation) return m;
  const chain: Bone[] = [];
  let current = project.bones.find((b) => b.name === boneName);
  const seen = new Set<string>();
  while (current && !seen.has(current.name)) {
    seen.add(current.name);
    chain.unshift(current);
    current = current.parent ? project.bones.find((b) => b.name === current!.parent) : undefined;
  }
  for (const bone of chain) {
    const p = pose?.[bone.name];
    if (!p) {
      if (isRotated(bone.rotation)) m.multiply(pivotRotation(bone.rotation, bone.pivot));
      continue;
    }
    // Blockbench: konum ofseti üst kemiğin uzayında, dönüş dinlenme dönüşüne eklenir, ölçek pivot etrafında.
    const rot: Vec3 = [bone.rotation[0] + p.rotation[0], bone.rotation[1] + p.rotation[1], bone.rotation[2] + p.rotation[2]];
    m.multiply(new Matrix4().makeTranslation(p.position[0], p.position[1], p.position[2]))
      .multiply(new Matrix4().makeTranslation(...bone.pivot))
      .multiply(rotationMatrix(rot))
      .multiply(new Matrix4().makeScale(...p.scale))
      .multiply(new Matrix4().makeTranslation(-bone.pivot[0], -bone.pivot[1], -bone.pivot[2]));
  }
  return m;
}

/** Küpün yerel uzayından (from/to koordinatları) model uzayına dönüşüm. */
export function cubeMatrix(project: Project, cube: Cube, useBoneRotation = true, pose?: Pose): Matrix4 {
  const m = boneMatrix(project, cube.bone, useBoneRotation, pose);
  if (isRotated(cube.rotation)) m.multiply(pivotRotation(cube.rotation!, cube.origin ?? cubeCenter(cube)));
  return m;
}
