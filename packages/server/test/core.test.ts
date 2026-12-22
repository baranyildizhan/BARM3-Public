import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Project } from '@barm3/shared';
import { boxVolume, subtractBox } from '../src/geometry/boxes.js';
import { boxCells, greedyMerge, layerCells, sphereCells, vkey, type VoxelMap } from '../src/geometry/voxels.js';
import { applyCells, ProjectStore, selectCubes, validateProject, voxelEdit } from '../src/store.js';
import { boxUvFaces, buildAtlas } from '../src/texture/atlas.js';
import { renderSlice } from '../src/inspect/slice.js';
import { exportProject } from '../src/export/index.js';

const tmp = () => mkdtempSync(path.join(tmpdir(), 'barm3-'));

test('greedyMerge: dolu 4x2x3 kutu tek küp olur', () => {
  const map: VoxelMap = new Map();
  for (const [x, y, z] of boxCells([0, 0, 0], [4, 2, 3], 'solid')) map.set(vkey(x, y, z), 'red');
  const boxes = greedyMerge(map);
  assert.equal(boxes.length, 1);
  assert.deepEqual(boxes[0], { from: [0, 0, 0], to: [4, 2, 3], color: 'red' });
});

test('greedyMerge: renkler ayrı kalır ve hacim korunur', () => {
  const map: VoxelMap = new Map();
  for (const [x, y, z] of sphereCells([0, 0, 0], 4, false)) map.set(vkey(x, y, z), x < 0 ? 'red' : 'blue');
  const boxes = greedyMerge(map);
  const vol = boxes.reduce((s, b) => s + boxVolume(b), 0);
  assert.equal(vol, map.size);
  for (const b of boxes) for (let x = b.from[0]; x < b.to[0]; x++) assert.equal(map.get(vkey(x, b.from[1], b.from[2])), b.color);
});

test('subtractBox: parçalar a - b hacmini verir ve b ile kesişmez', () => {
  const a = { from: [0, 0, 0] as [number, number, number], to: [10, 10, 10] as [number, number, number] };
  const b = { from: [2, 3, 4] as [number, number, number], to: [5, 12, 6] as [number, number, number] };
  const pieces = subtractBox(a, b);
  const vol = pieces.reduce((s, p) => s + boxVolume(p), 0);
  assert.equal(vol, 1000 - 3 * 7 * 2);
});

test('boxCells hollow/frame', () => {
  assert.equal(boxCells([0, 0, 0], [3, 3, 3], 'solid').length, 27);
  assert.equal(boxCells([0, 0, 0], [3, 3, 3], 'hollow').length, 26);
  assert.equal(boxCells([0, 0, 0], [3, 3, 3], 'frame').length, 20);
});

test('layerCells yön kuralları', () => {
  const { cells } = layerCells('z', 5, [10, 20], ['ab', 'c.'], { a: 'red', b: 'blue', c: null });
  assert.deepEqual(cells, [
    { cell: [10, 20, 5], color: 'red' },
    { cell: [11, 20, 5], color: 'blue' },
    { cell: [10, 19, 5], color: null },
  ]);
  const y = layerCells('y', 2, [0, 0], ['a', 'a'], { a: 'red' }).cells.map((c) => c.cell);
  assert.deepEqual(y, [
    [0, 2, 0],
    [0, 2, 1],
  ]);
});

test('boxUvFaces Blockbench yerleşimi', () => {
  const f = boxUvFaces(0, 0, 8, 8, 8); // oyuncu kafası
  assert.deepEqual(f.north, [8, 8, 16, 16]);
  assert.deepEqual(f.up, [16, 8, 8, 0]); // Blockbench: up yatay+dikey çevrilmiş
  assert.deepEqual(f.down, [24, 0, 16, 8]); // down yatay çevrilmiş
  assert.deepEqual(f.east, [0, 8, 8, 16]);
  assert.deepEqual(f.south, [24, 8, 32, 16]);
});

function demoStore(type: Project['type'] = 'geckolib_entity') {
  const store = new ProjectStore(tmp());
  store.create('demo', type, 'test');
  return store;
}

test('voxelEdit birleştirir; undo/redo çalışır', () => {
  const store = demoStore();
  store.mutate('fill', (p) => voxelEdit(p, 'root', (g) => applyCells(g, boxCells([0, 0, 0], [4, 4, 4], 'solid'), 'red', 'overwrite')));
  assert.equal(store.project.cubes.length, 1);
  store.mutate('carve', (p) => voxelEdit(p, 'root', (g) => applyCells(g, [[0, 0, 0]], null, 'overwrite')));
  assert.ok(store.project.cubes.length > 1);
  store.undo();
  assert.equal(store.project.cubes.length, 1);
  store.redo();
  assert.ok(store.project.cubes.length > 1);
});

test('mutate hata verince proje geri yüklenir (Java dönüş kuralı)', () => {
  const store = demoStore('java_block');
  assert.throws(() =>
    store.mutate('bad', (p) => {
      p.cubes.push({ id: 'c1', name: 'x', bone: null, from: [0, 0, 0], to: [1, 1, 1], color: 'red', voxel: false, rotation: [30, 0, 0] });
    }),
  );
  assert.equal(store.project.cubes.length, 0);
  const p = store.project;
  p.cubes.push({ id: 'c1', name: 'x', bone: null, from: [0, 0, 0], to: [1, 40, 1], color: 'red', voxel: false });
  assert.equal(validateProject(p).length, 1);
});

test('selectCubes boş seçiciyi reddeder', () => {
  const store = demoStore();
  assert.throws(() => selectCubes(store.project, {}));
  assert.equal(selectCubes(store.project, { all: true }).length, 0);
});

test('renderSlice basit kesit', () => {
  const store = demoStore();
  store.mutate('fill', (p) => voxelEdit(p, 'root', (g) => applyCells(g, boxCells([0, 0, 0], [2, 1, 1], 'solid'), 'red', 'overwrite')));
  const s = renderSlice(store.project, 'y', 0);
  assert.match(s, /^0 rr$/m);
});

test('Java dışa aktarımı: kare doku, 0-16 UV, item tanımı', async () => {
  const store = demoStore('java_item');
  store.mutate('add', (p) => {
    p.cubes.push({ id: 'c1', name: 'blade', bone: null, from: [7, 0, 7], to: [9, 16, 9], color: 'iron', voxel: false });
  });
  const atlas = buildAtlas(store.project);
  assert.equal(atlas.width, atlas.height);
  const dir = tmp();
  const res = await exportProject(store.project, dir, ['minecraft']);
  const model = JSON.parse(readFileSync(path.join(dir, 'assets/test/models/item/demo.json'), 'utf8'));
  for (const face of Object.values(model.elements[0].faces) as Array<{ uv: number[] }>)
    for (const v of face.uv) assert.ok(v >= 0 && v <= 16);
  const def = JSON.parse(readFileSync(path.join(dir, 'assets/test/items/demo.json'), 'utf8'));
  assert.deepEqual(def, { model: { type: 'minecraft:model', model: 'test:item/demo' } });
  assert.equal(res.files.length, 3);
});

test('GeckoLib dışa aktarımı: Bedrock X çevirmesi', async () => {
  const store = demoStore('geckolib_entity');
  store.mutate('add', (p) => {
    p.bones.push({ name: 'arm', parent: 'root', pivot: [5, 22, 0], rotation: [10, 20, 30] });
    p.cubes.push({ id: 'c1', name: 'arm', bone: 'arm', from: [4, 12, -2], to: [8, 24, 2], color: 'skin', voxel: false });
  });
  const dir = tmp();
  await exportProject(store.project, dir, ['minecraft']);
  const geo = JSON.parse(readFileSync(path.join(dir, 'assets/test/geckolib/models/demo.geo.json'), 'utf8'));
  const arm = geo['minecraft:geometry'][0].bones.find((b: { name: string }) => b.name === 'arm');
  assert.deepEqual(arm.pivot, [-5, 22, 0]);
  assert.deepEqual(arm.rotation, [-10, -20, 30]);
  assert.deepEqual(arm.cubes[0].origin, [-8, 12, -2]);
  assert.deepEqual(arm.cubes[0].size, [4, 12, 4]);
});

test('kayıt atomik: eşzamanlı kayıtlarda dosya hep geçerli kalır, geçici dosya bırakmaz', async () => {
  const dir = tmp();
  const store = new ProjectStore(dir);
  store.create('atomic', 'geckolib_entity', 'barm3');
  // art arda kayıtlar (kapanışta flushSave + save gibi) birbirinin dosyasını kesmemeli
  const files = await Promise.all([store.save(), store.save(), store.save()]);
  const file = files[0]!;
  const loaded = JSON.parse(readFileSync(file, 'utf8')) as Project;
  assert.equal(loaded.name, 'atomic');
  assert.deepEqual(await store.listProjects(), ['atomic']);
  assert.deepEqual(readdirSync(path.dirname(file)), ['atomic.barm3.json']);
  store.flushSave();
});
