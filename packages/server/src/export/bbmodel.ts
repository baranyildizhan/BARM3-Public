import { randomUUID } from 'node:crypto';
import { CHANNELS, FACES, FORMATS, isRotated, toBedrockValue, type Bone, type Project } from '@barm3/shared';
import type { Atlas } from '../texture/atlas.js';
import { resolvedDisplay } from './java.js';

/** Blockbench'te açılabilen .bbmodel. GeckoLib türleri için GeckoLib Blockbench eklentisi gerekir. */
export function buildBbmodel(project: Project, atlas: Atlas, png: Buffer): object {
  const rules = FORMATS[project.type];
  const boxUv = rules.uvMode === 'box';
  const uuids = new Map<string, string>();

  const elements = project.cubes.map((cube) => {
    const uuid = randomUUID();
    uuids.set(cube.id, uuid);
    const uv = atlas.cubes.get(cube.id)!;
    const faces: Record<string, object> = {};
    for (const face of FACES) {
      const f = uv.faces[face];
      faces[face] = f ? { uv: f, texture: 0 } : { uv: [0, 0, 0, 0], texture: null };
    }
    const el: Record<string, unknown> = {
      name: cube.name,
      box_uv: boxUv,
      rescale: false,
      locked: false,
      render_order: 'default',
      allow_mirror_modeling: true,
      from: cube.from,
      to: cube.to,
      autouv: 0,
      color: 0,
      origin: cube.origin ?? [(cube.from[0] + cube.to[0]) / 2, (cube.from[1] + cube.to[1]) / 2, (cube.from[2] + cube.to[2]) / 2],
      faces,
      type: 'cube',
      uuid,
    };
    if (cube.inflate) el.inflate = cube.inflate;
    if (isRotated(cube.rotation)) el.rotation = cube.rotation;
    if (uv.uvOffset) el.uv_offset = uv.uvOffset;
    return el;
  });

  const boneUuids = new Map(project.bones.map((b) => [b.name, randomUUID()]));
  const groupNode = (bone: Bone): object => ({
    name: bone.name,
    origin: bone.pivot,
    rotation: bone.rotation,
    color: 0,
    uuid: boneUuids.get(bone.name)!,
    export: true,
    mirror_uv: false,
    isOpen: true,
    locked: false,
    visibility: true,
    autouv: 0,
    children: [
      ...project.bones.filter((b) => b.parent === bone.name).map(groupNode),
      ...project.cubes.filter((c) => c.bone === bone.name).map((c) => uuids.get(c.id)!),
    ],
  });
  const outliner = [
    ...project.bones.filter((b) => !b.parent).map(groupNode),
    ...project.cubes.filter((c) => !c.bone).map((c) => uuids.get(c.id)!),
  ];

  return {
    meta: { format_version: '4.10', model_format: rules.blockbenchFormat, box_uv: boxUv },
    name: project.name,
    model_identifier: project.name,
    visible_box: [1, 1, 0],
    variable_placeholders: '',
    variable_placeholder_buttons: [],
    timeline_setups: [],
    unhandled_root_fields: {},
    resolution: { width: atlas.width, height: atlas.height },
    elements,
    outliner,
    textures: [
      {
        path: '',
        name: `${project.name}.png`,
        folder: '',
        namespace: project.namespace,
        id: '0',
        group: '',
        width: atlas.width,
        height: atlas.height,
        uv_width: atlas.width,
        uv_height: atlas.height,
        particle: false,
        use_as_default: false,
        layers_enabled: false,
        render_mode: 'default',
        render_sides: 'auto',
        frame_time: 1,
        frame_order_type: 'loop',
        frame_order: '',
        frame_interpolate: false,
        visible: true,
        internal: true,
        saved: false,
        uuid: randomUUID(),
        source: `data:image/png;base64,${png.toString('base64')}`,
      },
    ],
    animations: (project.animations ?? []).map((anim) => ({
      uuid: randomUUID(),
      name: `animation.${project.name}.${anim.name}`,
      loop: anim.loop === 'hold' ? 'hold' : anim.loop,
      override: false,
      length: anim.length,
      snapping: 24,
      selected: false,
      anim_time_update: '',
      blend_weight: '',
      start_delay: '',
      loop_delay: '',
      animators: Object.fromEntries(
        Object.entries(anim.tracks).map(([bone, track]) => [
          boneUuids.get(bone)!,
          {
            name: bone,
            type: 'bone',
            keyframes: CHANNELS.flatMap((ch) =>
              (track[ch] ?? []).map((k, i, keys) => {
                const v = toBedrockValue(ch, k.value);
                // Blockbench'te step, karenin SONRAKİ geçişini tutar; bizde step karesine GİREN geçiş tutulur.
                // catmullrom'u Blockbench iki uçtan birine bakarak uygular; karışık durumlarda önizleme biraz farklı olabilir.
                const interpolation = keys[i + 1]?.easing === 'step' ? 'step' : k.easing === 'catmullrom' ? 'catmullrom' : 'linear';
                return {
                  channel: ch,
                  data_points: [{ x: String(v[0]), y: String(v[1]), z: String(v[2]) }],
                  uuid: randomUUID(),
                  time: k.time,
                  color: -1,
                  interpolation,
                  // GeckoLib Blockbench eklentisinin easing alanı
                  ...(k.easing && k.easing !== 'linear' && k.easing !== 'step' && k.easing !== 'catmullrom' ? { easing: k.easing } : {}),
                };
              }),
            ),
          },
        ]),
      ),
    })),
    ...(project.type === 'geckolib_entity' ? {} : { display: project.type === 'geckolib_item' ? (project.display ?? {}) : resolvedDisplay(project) }),
  };
}
