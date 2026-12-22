import { DEFAULT_DISPLAY, FACES, isRotated, type Project } from '@barm3/shared';
import type { Atlas } from '../texture/atlas.js';

const r = (v: number) => Math.round(v * 10000) / 10000;

/** Java blok/eşya modeli. UV'ler Minecraft'ın 0-16 uzayına ölçeklenir (doku karedir). */
export function buildJavaModel(project: Project, atlas: Atlas, textureRef: string): object {
  const scaleU = 16 / atlas.width;
  const scaleV = 16 / atlas.height;
  const elements = project.cubes.map((cube) => {
    const uv = atlas.cubes.get(cube.id)!;
    const faces: Record<string, object> = {};
    for (const face of FACES) {
      const f = uv.faces[face];
      if (!f) continue;
      faces[face] = { uv: [r(f[0] * scaleU), r(f[1] * scaleV), r(f[2] * scaleU), r(f[3] * scaleV)], texture: '#0' };
    }
    const el: Record<string, unknown> = { name: cube.name, from: cube.from, to: cube.to };
    if (isRotated(cube.rotation)) {
      const axisIndex = cube.rotation!.findIndex((v) => v !== 0);
      el.rotation = {
        angle: cube.rotation![axisIndex],
        axis: 'xyz'[axisIndex],
        origin: cube.origin ?? [(cube.from[0] + cube.to[0]) / 2, (cube.from[1] + cube.to[1]) / 2, (cube.from[2] + cube.to[2]) / 2],
      };
    }
    el.faces = faces;
    return el;
  });
  const out: Record<string, unknown> = {
    credit: 'Made with BARM3',
  };
  if (atlas.width !== 16 || atlas.height !== 16) out.texture_size = [atlas.width, atlas.height];
  out.textures = { '0': textureRef, particle: textureRef };
  out.elements = elements;
  out.display = resolvedDisplay(project);
  return out;
}

/** Varsayılan görüntüleme ayarlarının üzerine projede tanımlananlar. */
export function resolvedDisplay(project: Project) {
  return { ...DEFAULT_DISPLAY, ...project.display };
}
