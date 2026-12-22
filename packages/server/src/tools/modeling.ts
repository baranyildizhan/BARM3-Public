import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Matrix4, Vector3 } from 'three';
import { z } from 'zod';
import { AXIS_INDEX, faceFromNormal, FACE_NORMALS, FORMATS, isRotated, type Cube, type FaceName, type Vec3 } from '@barm3/shared';
import { normalizeBox } from '../geometry/boxes.js';
import { dropPaint, remapPaint } from '../texture/paint.js';
import { boneDescendants, checkColor, getBone, newCubeId, resolveBone, selectCubes, UserError } from '../store.js';
import { axis, boneName, colorRef, defineTool, faceColors, idList, modelSummary, target, vec3, type ToolContext } from './common.js';

function cleanFaces(faces: Partial<Record<FaceName, string | undefined>> | undefined) {
  if (!faces) return undefined;
  const out = Object.fromEntries(Object.entries(faces).filter(([, v]) => v !== undefined)) as Partial<Record<FaceName, string>>;
  return Object.keys(out).length ? out : undefined;
}

export function registerModelingTools(server: McpServer, ctx: ToolContext) {
  const { store } = ctx;

  // ---------------- kemikler ----------------

  defineTool(
    server,
    ctx,
    'create_bone',
    'Kemik (Blockbench grubu) oluşturur. GeckoLib animasyonları kemikleri döndürür; pivot eklem noktası olmalı (ör. kol için omuz). Java formatlarında sadece klasördür.',
    {
      name: boneName,
      pivot: vec3.optional().describe('Dönüş merkezi, mutlak koordinat. Varsayılan [0,0,0]'),
      parent: z.string().optional().describe('Üst kemik'),
      rotation: vec3.optional().describe('Dinlenme pozu dönüşü (derece)'),
    },
    ({ name, pivot, parent, rotation }) => {
      store.mutate('create_bone', (p) => {
        if (p.bones.some((b) => b.name === name)) throw new UserError(`Kemik zaten var: ${name}`);
        if (parent) getBone(p, parent);
        p.bones.push({ name, parent: parent ?? null, pivot: pivot ?? [0, 0, 0], rotation: rotation ?? [0, 0, 0] });
      });
      return { text: `Kemik "${name}" oluşturuldu${parent ? ` (üst: ${parent})` : ''}.` };
    },
  );

  defineTool(
    server,
    ctx,
    'edit_bone',
    'Kemiği yeniden adlandırır, pivot/dönüş/üst kemiğini değiştirir. Pivotu değiştirmek küpleri hareket ettirmez.',
    {
      name: z.string(),
      rename: boneName.optional(),
      pivot: vec3.optional(),
      rotation: vec3.optional(),
      parent: z.string().nullable().optional().describe('null = kök seviye'),
    },
    ({ name, rename, pivot, rotation, parent }) => {
      store.mutate('edit_bone', (p) => {
        const bone = getBone(p, name);
        if (parent !== undefined) {
          if (parent !== null) {
            getBone(p, parent);
            if (boneDescendants(p, name).has(parent)) throw new UserError('Kemik kendi alt kemiğine bağlanamaz.');
          }
          bone.parent = parent;
        }
        if (pivot) bone.pivot = pivot;
        if (rotation) bone.rotation = rotation;
        if (rename && rename !== name) {
          if (p.bones.some((b) => b.name === rename)) throw new UserError(`Kemik zaten var: ${rename}`);
          bone.name = rename;
          for (const b of p.bones) if (b.parent === name) b.parent = rename;
          for (const c of p.cubes) if (c.bone === name) c.bone = rename;
          for (const a of p.animations ?? [])
            if (a.tracks[name]) {
              a.tracks[rename] = a.tracks[name];
              delete a.tracks[name];
            }
        }
      });
      return { text: `Kemik "${rename ?? name}" güncellendi.` };
    },
  );

  defineTool(
    server,
    ctx,
    'delete_bone',
    'Kemiği siler. deleteContents=false ise küpleri ve alt kemikleri üst kemiğe taşınır.',
    { name: z.string(), deleteContents: z.boolean().optional().describe('Varsayılan false') },
    ({ name, deleteContents }) => {
      const removed = store.mutate('delete_bone', (p) => {
        const bone = getBone(p, name);
        if (deleteContents) {
          const tree = boneDescendants(p, name);
          const before = p.cubes.length;
          p.cubes = p.cubes.filter((c) => !c.bone || !tree.has(c.bone));
          p.bones = p.bones.filter((b) => !tree.has(b.name));
          for (const a of p.animations ?? []) for (const b of tree) delete a.tracks[b];
          return before - p.cubes.length;
        }
        if (!bone.parent && FORMATS[p.type].requiresBone && p.cubes.some((c) => c.bone === name))
          throw new UserError('Kök kemiğin küpleri taşınacak üst kemik yok; deleteContents=true ver veya küpleri önce taşı.');
        for (const c of p.cubes) if (c.bone === name) c.bone = bone.parent;
        for (const b of p.bones) if (b.parent === name) b.parent = bone.parent;
        p.bones = p.bones.filter((b) => b !== bone);
        for (const a of p.animations ?? []) delete a.tracks[name];
        return 0;
      });
      return { text: `Kemik "${name}" silindi${removed ? `, ${removed} küp silindi` : ''}.\n${modelSummary(store.project)}` };
    },
  );

  // ---------------- küpler ----------------

  const cubeInput = z.object({
    from: vec3.describe('Köşe koordinatı (min köşe)'),
    to: vec3.describe('Köşe koordinatı (max köşe). [0,0,0]→[16,16,16] tam bir blok'),
    color: colorRef,
    bone: z.string().optional().describe('Varsayılan: GeckoLib\'de "root", Java\'da yok'),
    name: z.string().optional(),
    faces: faceColors.optional(),
    rotation: vec3.optional().describe('Derece [x,y,z]'),
    origin: vec3.optional().describe('Küp dönüş merkezi; varsayılan küp merkezi'),
    inflate: z.number().optional().describe('Boyutu UV değiştirmeden şişirir (ör. 0.25 şapka katmanı)'),
  });

  defineTool(
    server,
    ctx,
    'add_cubes',
    'Blockbench gibi serbest boyutlu küpler ekler (toplu). Kafa, gövde, kol gibi düzgün parçalar için en temiz yol budur. Döner/şişirilmiş küpler de buradan.',
    { cubes: z.array(cubeInput).min(1).max(500) },
    ({ cubes }) => {
      const ids = store.mutate(
        'add_cubes',
        (p) =>
          cubes.map((c) => {
            checkColor(p, c.color);
            const faces = cleanFaces(c.faces);
            for (const fc of Object.values(faces ?? {})) checkColor(p, fc!);
            const b = normalizeBox(c.from, c.to);
            const cube: Cube = {
              id: newCubeId(p),
              name: c.name ?? 'cube',
              bone: resolveBone(p, c.bone),
              from: b.from,
              to: b.to,
              color: c.color,
              voxel: false,
            };
            if (faces) cube.faceColors = faces;
            if (c.rotation && isRotated(c.rotation)) cube.rotation = c.rotation;
            if (c.origin) cube.origin = c.origin;
            if (c.inflate) cube.inflate = c.inflate;
            p.cubes.push(cube);
            return cube.id;
          }),
        (ids) => ids,
      );
      return { text: `+${ids.length} küp: ${idList(ids)}\n${modelSummary(store.project)}`, changed: ids };
    },
  );

  defineTool(
    server,
    ctx,
    'edit_cubes',
    'Seçilen küplerin rengini, yüz renklerini, kemiğini, adını, dönüşünü veya şişirmesini değiştirir. from/to sadece tek küp seçiliyken verilebilir.',
    {
      target,
      color: colorRef.optional(),
      faces: faceColors.optional().describe('Verilen yüzlerin rengini ayarlar (diğer yüz renkleri korunur)'),
      clearFaces: z.boolean().optional().describe('Yüz renklerini temizle'),
      bone: z.string().optional(),
      name: z.string().optional(),
      rotation: vec3.optional(),
      origin: vec3.optional(),
      inflate: z.number().optional(),
      from: vec3.optional(),
      to: vec3.optional(),
    },
    (args) => {
      let droppedPaint = false;
      const ids = store.mutate(
        'edit_cubes',
        (p) => {
          const cubes = selectCubes(p, args.target);
          if (!cubes.length) throw new UserError('Seçiciye uyan küp yok.');
          if ((args.from || args.to) && cubes.length !== 1) throw new UserError('from/to için tek küp seç.');
          if (args.color) checkColor(p, args.color);
          const faces = cleanFaces(args.faces);
          for (const fc of Object.values(faces ?? {})) checkColor(p, fc!);
          if (args.bone) getBone(p, args.bone);
          for (const c of cubes) {
            if (args.color) c.color = args.color;
            if (args.clearFaces) delete c.faceColors;
            if (faces) c.faceColors = { ...c.faceColors, ...faces };
            if (args.bone) c.bone = args.bone;
            if (args.name) c.name = args.name;
            if (args.rotation) {
              if (isRotated(args.rotation)) c.rotation = args.rotation;
              else delete c.rotation;
            }
            if (args.origin) c.origin = args.origin;
            if (args.inflate !== undefined) {
              if (args.inflate) c.inflate = args.inflate;
              else delete c.inflate;
            }
            if (args.from || args.to) {
              const b = normalizeBox(args.from ?? c.from, args.to ?? c.to);
              const resized = [0, 1, 2].some((i) => b.to[i] - b.from[i] !== c.to[i] - c.from[i]);
              c.from = b.from;
              c.to = b.to;
              if (resized && dropPaint(c)) droppedPaint = true;
            }
          }
          return cubes.map((c) => c.id);
        },
        (ids) => ids,
      );
      return {
        text: `${ids.length} küp güncellendi: ${idList(ids)}${droppedPaint ? '\nUyarı: boyutu değişen küpün yüz boyası silindi.' : ''}`,
        changed: ids,
      };
    },
  );

  defineTool(
    server,
    ctx,
    'delete_cubes',
    'Seçilen küpleri siler. Bir bölgeyi oymak (küpleri kesmek) için erase_region kullan.',
    { target },
    ({ target: t }) => {
      const ids = store.mutate('delete_cubes', (p) => {
        const sel = new Set(selectCubes(p, t).map((c) => c.id));
        p.cubes = p.cubes.filter((c) => !sel.has(c.id));
        return [...sel];
      });
      return { text: `-${ids.length} küp: ${idList(ids)}\n${modelSummary(store.project)}` };
    },
  );

  defineTool(
    server,
    ctx,
    'transform',
    [
      'Seçilen küplere geometrik işlem uygular:',
      '- move: offset kadar taşır',
      '- copy: offset kadar kaydırılmış kopya oluşturur',
      '- mirror: axis eksenine dik, pivot[axis] düzlemine göre aynalar (varsayılan pivot 0 → x=0 simetrisi). keepOriginal (varsayılan true) ile aynalanmış kopya üretir: sol kol → sağ kol.',
      '- rotate: axis etrafında pivot noktasından 90/180/270° döndürür (küplerin kendisi dönmez, yerleşimi döner).',
      'toBone verilirse sonuç küpleri o kemiğe taşınır (ör. aynalanmış kopya için "leg_right").',
    ].join('\n'),
    {
      target,
      op: z.enum(['move', 'copy', 'mirror', 'rotate']),
      offset: vec3.optional(),
      axis: axis.optional().describe('mirror/rotate için'),
      angle: z.union([z.literal(90), z.literal(180), z.literal(270), z.literal(-90)]).optional(),
      pivot: vec3.optional().describe('mirror/rotate merkezi, varsayılan [0,0,0]'),
      keepOriginal: z.boolean().optional().describe('mirror için, varsayılan true'),
      toBone: z.string().optional(),
    },
    (args) => {
      const ids = store.mutate(
        `transform:${args.op}`,
        (p) => {
          const cubes = selectCubes(p, args.target);
          if (!cubes.length) throw new UserError('Seçiciye uyan küp yok.');
          if (args.toBone) getBone(p, args.toBone);
          const pivot = args.pivot ?? [0, 0, 0];
          const result: string[] = [];

          if (args.op === 'move' || args.op === 'copy') {
            if (!args.offset) throw new UserError(`${args.op} için offset gerekli.`);
            const o = args.offset;
            const add = (v: Vec3): Vec3 => [v[0] + o[0], v[1] + o[1], v[2] + o[2]];
            for (const c of cubes) {
              const t: Cube = args.op === 'copy' ? structuredClone(c) : c;
              if (args.op === 'copy') {
                t.id = newCubeId(p);
                p.cubes.push(t);
              }
              t.from = add(t.from);
              t.to = add(t.to);
              if (t.origin) t.origin = add(t.origin);
              if (args.toBone) t.bone = args.toBone;
              result.push(t.id);
            }
            return result;
          }

          if (!args.axis) throw new UserError(`${args.op} için axis gerekli.`);
          const a = AXIS_INDEX[args.axis];

          if (args.op === 'mirror') {
            const keep = args.keepOriginal ?? true;
            const m = (v: Vec3): Vec3 => {
              const r = [...v] as Vec3;
              r[a] = 2 * pivot[a] - v[a];
              return r;
            };
            const swap: Record<number, [FaceName, FaceName]> = { 0: ['east', 'west'], 1: ['up', 'down'], 2: ['north', 'south'] };
            for (const c of cubes) {
              const before = structuredClone(c);
              const t: Cube = keep ? structuredClone(c) : c;
              if (keep) {
                t.id = newCubeId(p);
                p.cubes.push(t);
              }
              const b = normalizeBox(m(t.from), m(t.to));
              t.from = b.from;
              t.to = b.to;
              if (t.origin) t.origin = m(t.origin);
              if (t.rotation) t.rotation = t.rotation.map((r, i) => (i === a ? r : -r)) as Vec3;
              if (t.faceColors) {
                const [f1, f2] = swap[a];
                const fc = { ...t.faceColors };
                [fc[f1], fc[f2]] = [t.faceColors[f2], t.faceColors[f1]];
                t.faceColors = cleanFaces(fc);
              }
              remapPaint(before, t, m, (n) => n.map((v, i) => (i === a ? -v : v)) as Vec3);
              if (args.toBone) t.bone = args.toBone;
              result.push(t.id);
            }
            return result;
          }

          // rotate
          const angle = args.angle ?? 90;
          if (cubes.some((c) => isRotated(c.rotation))) throw new UserError('rotate işlemi kendi dönüşü olan küplerde desteklenmiyor.');
          const axisVec = new Vector3(a === 0 ? 1 : 0, a === 1 ? 1 : 0, a === 2 ? 1 : 0);
          const rot = new Matrix4().makeRotationAxis(axisVec, (angle * Math.PI) / 180);
          const rp = (v: Vec3): Vec3 => {
            const q = new Vector3(v[0] - pivot[0], v[1] - pivot[1], v[2] - pivot[2]).applyMatrix4(rot);
            return [Math.round((q.x + pivot[0]) * 1e6) / 1e6, Math.round((q.y + pivot[1]) * 1e6) / 1e6, Math.round((q.z + pivot[2]) * 1e6) / 1e6];
          };
          const rn = (n: Vec3): Vec3 => {
            const q = new Vector3(...n).applyMatrix4(rot);
            return [Math.round(q.x), Math.round(q.y), Math.round(q.z)];
          };
          for (const c of cubes) {
            const before = structuredClone(c);
            const b = normalizeBox(rp(c.from), rp(c.to));
            c.from = b.from;
            c.to = b.to;
            if (c.origin) c.origin = rp(c.origin);
            if (c.faceColors) {
              const fc: Partial<Record<FaceName, string>> = {};
              for (const [f, col] of Object.entries(c.faceColors) as [FaceName, string][])
                fc[faceFromNormal(rn(FACE_NORMALS[f]))!] = col;
              c.faceColors = fc;
            }
            remapPaint(before, c, rp, rn);
            if (args.toBone) c.bone = args.toBone;
            result.push(c.id);
          }
          return result;
        },
        (ids) => ids,
      );
      return { text: `${args.op}: ${ids.length} küp → ${idList(ids)}\n${modelSummary(store.project)}`, changed: ids };
    },
  );
}
