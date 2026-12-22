import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Project } from '@barm3/shared';
import { buildAtlas } from '../texture/atlas.js';
import { encodePng } from '../texture/png.js';
import { buildBbmodel } from './bbmodel.js';
import { buildAnimationJson, buildGeoJson } from './geckolib.js';
import { buildJavaModel } from './java.js';

export type ExportFormat = 'minecraft' | 'bbmodel';

export interface ExportResult {
  files: string[];
  textureSize: [number, number];
}

/**
 * outDir altına `assets/<namespace>/...` yapısında yazar; bu klasör doğrudan modun
 * `src/main/resources` klasörü olabilir.
 */
export async function exportProject(project: Project, outDir: string, formats: ExportFormat[]): Promise<ExportResult> {
  const atlas = buildAtlas(project);
  const png = encodePng(atlas.width, atlas.height, atlas.rgba);
  const ns = project.namespace;
  const name = project.name;
  const assets = path.join(outDir, 'assets', ns);
  const files: string[] = [];
  const write = async (file: string, data: string | Buffer) => {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, data);
    files.push(file);
  };
  const json = (o: object) => JSON.stringify(o, null, 2) + '\n';

  if (formats.includes('minecraft')) {
    switch (project.type) {
      case 'geckolib_entity':
        await write(path.join(assets, 'geckolib/models', `${name}.geo.json`), json(buildGeoJson(project, atlas)));
        await write(path.join(assets, 'geckolib/animations', `${name}.animation.json`), json(buildAnimationJson(project)));
        await write(path.join(assets, 'textures/entity', `${name}.png`), png);
        break;
      case 'geckolib_item':
        await write(path.join(assets, 'geckolib/models', `${name}.geo.json`), json(buildGeoJson(project, atlas)));
        await write(path.join(assets, 'geckolib/animations', `${name}.animation.json`), json(buildAnimationJson(project)));
        await write(path.join(assets, 'textures/item', `${name}.png`), png);
        await write(
          path.join(assets, 'items', `${name}.json`),
          json({ model: { type: 'minecraft:special', base: `${ns}:item/${name}`, model: { type: 'geckolib:geckolib' } } }),
        );
        await write(
          path.join(assets, 'models/item', `${name}.json`),
          json({ textures: { particle: `${ns}:item/${name}` }, ...(project.display ? { display: project.display } : {}) }),
        );
        break;
      case 'java_block':
        await write(path.join(assets, 'models/block', `${name}.json`), json(buildJavaModel(project, atlas, `${ns}:block/${name}`)));
        await write(path.join(assets, 'textures/block', `${name}.png`), png);
        await write(path.join(assets, 'blockstates', `${name}.json`), json({ variants: { '': { model: `${ns}:block/${name}` } } }));
        await write(path.join(assets, 'items', `${name}.json`), json({ model: { type: 'minecraft:model', model: `${ns}:block/${name}` } }));
        break;
      case 'java_item':
        await write(path.join(assets, 'models/item', `${name}.json`), json(buildJavaModel(project, atlas, `${ns}:item/${name}`)));
        await write(path.join(assets, 'textures/item', `${name}.png`), png);
        await write(path.join(assets, 'items', `${name}.json`), json({ model: { type: 'minecraft:model', model: `${ns}:item/${name}` } }));
        break;
    }
  }
  if (formats.includes('bbmodel')) {
    await write(path.join(outDir, `${name}.bbmodel`), JSON.stringify(buildBbmodel(project, atlas, png)));
  }
  return { files, textureSize: [atlas.width, atlas.height] };
}
