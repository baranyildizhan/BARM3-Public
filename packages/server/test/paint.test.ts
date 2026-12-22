import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Cube, Project, Vec3 } from '@barm3/shared';
import { ProjectStore, validateProject } from '../src/store.js';
import { buildAtlas, texelOf } from '../src/texture/atlas.js';
import { applyNoise, applyRows, inheritPaint, remapPaint } from '../src/texture/paint.js';

function store(type: Project['type']) {
  const s = new ProjectStore(mkdtempSync(path.join(tmpdir(), 'barm3-')));
  s.create('t', type, 'test');
  return s;
}

const cube = (from: Vec3, to: Vec3, extra: Partial<Cube> = {}): Cube => ({
  id: 'c1',
  name: 'c',
  bone: null,
  from,
  to,
  color: 'white',
  voxel: false,
  ...extra,
});

function pixel(atlas: ReturnType<typeof buildAtlas>, x: number, y: number) {
  const i = (y * atlas.width + x) * 4;
  return [atlas.rgba[i], atlas.rgba[i + 1], atlas.rgba[i + 2]];
}

test('paint_face: sol-üst piksel atlasta UV başlangıcına yazılır (yüz başına UV)', () => {
  const s = store('java_block');
  const c = cube([0, 0, 0], [4, 3, 2]);
  assert.equal(applyRows(c, 'north', ['r'], { r: '#ff0000' }, [0, 0], false), null);
  s.project.cubes.push(c);
  const atlas = buildAtlas(s.project);
  const uv = atlas.cubes.get('c1')!.faces.north!;
  assert.deepEqual(pixel(atlas, uv[0], uv[1]), [255, 0, 0]);
  assert.deepEqual(pixel(atlas, uv[0] + 1, uv[1]), [242, 242, 242]);
});

test('paint_face: box UV up yüzü çevrilmiş UV ile doğru texele düşer', () => {
  const s = store('geckolib_entity');
  const c = cube([0, 0, 0], [5, 3, 2], { bone: 'root' });
  applyRows(c, 'up', ['r'], { r: '#ff0000' }, [0, 0], false);
  s.project.cubes.push(c);
  const atlas = buildAtlas(s.project);
  const uv = atlas.cubes.get('c1')!.faces.up!;
  const [x, y] = texelOf(uv, 5, 2, 0, 0);
  // up = [u+d+w, v+d, u+d, v]: sol-üst piksel sağ-alt texelde
  assert.equal(x, uv[0] - 1);
  assert.equal(y, uv[1] - 1);
  assert.deepEqual(pixel(atlas, x, y), [255, 0, 0]);
});

test('paint_face: sığmayan desen hata verir, clip ile kırpılır; boyut doğrulanır', () => {
  const c = cube([0, 0, 0], [2, 2, 2]);
  assert.match(applyRows(c, 'north', ['rrr'], { r: 'red' }, [0, 0], false)!, /sığmıyor/);
  assert.equal(applyRows(c, 'north', ['rrr'], { r: 'red' }, [0, 0], true), null);
  assert.deepEqual(c.paint!.north, [
    ['red', 'red'],
    [null, null],
  ]);
  const s = store('java_block');
  c.to = [3, 2, 2];
  s.project.cubes.push(c);
  assert.equal(validateProject(s.project).length, 1);
});

test('mirror x: east yüzündeki desen west yüzüne yatay çevrilerek geçer', () => {
  const before = cube([2, 0, 0], [5, 2, 3]);
  // east: sol = south (+Z). (0,0) = +Z köşesi, üst
  applyRows(before, 'east', ['r..'], { r: 'red' }, [0, 0], false);
  const after = cube([-5, 0, 0], [-2, 2, 3]);
  remapPaint(before, after, (p) => [-p[0], p[1], p[2]], (n) => [-n[0], n[1], n[2]]);
  // west: sol = north (-Z) → +Z köşesi en sağ sütunda
  assert.deepEqual(after.paint!.west![0], [null, null, 'red']);
  assert.equal(after.paint!.east, undefined);
});

test('rotate 90° y: north yüzü west yüzüne taşınır, piksel sayısı korunur', () => {
  const before = cube([0, 0, 0], [4, 2, 2]);
  applyRows(before, 'north', ['ab..', '...c'], { a: 'red', b: 'blue', c: 'lime' }, [0, 0], false);
  const rot = (p: Vec3): Vec3 => [p[2], p[1], -p[0]];
  const after = cube([0, 0, -4], [2, 2, 0]);
  remapPaint(before, after, rot, rot);
  const px = after.paint!.west!;
  assert.equal(px.flat().filter(Boolean).length, 3);
  assert.equal(px.length, 2);
  assert.equal(px[0].length, 4);
});

test('inheritPaint: kesilen parça kendi düzlemindeki pikselleri korur', () => {
  const source = cube([0, 0, 0], [4, 2, 1]);
  applyRows(source, 'north', ['abcd', 'efgh'], { a: 'red', b: 'blue', c: 'lime', d: 'pink', e: 'red', f: 'blue', g: 'lime', h: 'pink' }, [0, 0], false);
  const piece = cube([0, 0, 0], [2, 2, 1]);
  inheritPaint(source, piece);
  // north'ta sol = +X: orijinal sütun 2,3 → x∈[1,2],[0,1] → parçanın sütun 0,1
  assert.deepEqual(piece.paint!.north, [
    ['lime', 'pink'],
    ['lime', 'pink'],
  ]);
});

test('texture_noise tohumlu ve tekrarlanabilir', () => {
  const a = cube([0, 0, 0], [8, 8, 8]);
  const b = cube([0, 0, 0], [8, 8, 8]);
  const na = applyNoise(a, 'north', ['red', 'blue'], 0.3, 7, true);
  const nb = applyNoise(b, 'north', ['red', 'blue'], 0.3, 7, true);
  assert.equal(na, nb);
  assert.deepEqual(a.paint, b.paint);
  assert.ok(na > 5 && na < 40);
});
