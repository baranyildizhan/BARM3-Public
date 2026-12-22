import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { faceTexelSize, type Cube, type Vec3 } from '@barm3/shared';
import { ProjectStore } from '../src/store.js';
import { createComposer, shadeStep } from '../src/texture/compose.js';
import { netLayout, netToFace } from '../src/texture/net.js';
import { applyRows, layerPixels } from '../src/texture/paint.js';
import { sampleMaterial, sampleStroke, surfaceSampler, type PatternOptions } from '../src/texture/patterns.js';
import { buildShading } from '../src/texture/shading.js';
import { textureStats } from '../src/texture/stats.js';

const cube = (id: string, from: Vec3, to: Vec3, extra: Partial<Cube> = {}): Cube => ({ id, name: id, bone: 'root', from, to, color: 'white', voxel: false, ...extra });

function store() {
  const s = new ProjectStore(mkdtempSync(path.join(tmpdir(), 'barm3-')));
  s.create('t', 'geckolib_entity', 'test');
  return s;
}

test('netLayout: boyutlar ve eşleme', () => {
  const l = netLayout({ from: [0, 0, 0], to: [4, 3, 2] }); // w4 h3 d2
  assert.equal(l.width, 12);
  assert.equal(l.height, 7);
  assert.deepEqual(netToFace(l, 0, 2), { face: 'north', c: 0, r: 0 });
  assert.deepEqual(netToFace(l, 4, 2), { face: 'west', c: 0, r: 0 });
  assert.deepEqual(netToFace(l, 6, 0), { face: 'up', c: 0, r: 0 });
  assert.deepEqual(netToFace(l, 9, 6), { face: 'down', c: 3, r: 1 });
  assert.equal(netToFace(l, 0, 0), null);
});

test('surfaceSampler: köşede komşu iki yüz aynı iç noktayı örnekler (desen kesintisiz)', () => {
  const s = store();
  const c = cube('c1', [0, 0, 0], [6, 4, 3]);
  s.project.cubes.push(c);
  const sample = surfaceSampler(s.project);
  const [cols] = faceTexelSize(c, 'north');
  for (let r = 0; r < 4; r++) {
    // north'un en sağ sütunu (x=min kenarı) ile west'in ilk sütunu (z=min kenarı)
    const a = sample(c, 'north', cols - 1, r).inner;
    const b = sample(c, 'west', 0, r).inner;
    assert.deepEqual(a.map((v) => +v.toFixed(6)), b.map((v) => +v.toFixed(6)));
  }
  // üst yüz ile north'un üst satırı da aynı köşe voxelini paylaşır
  const up = sample(c, 'up', 2, 0).inner;
  const north = sample(c, 'north', cols - 1 - 2, 0).inner;
  assert.deepEqual(up.map((v) => +v.toFixed(6)), north.map((v) => +v.toFixed(6)));
});

test('sampleMaterial: tohumlu ve rampa renkleri dışına çıkmaz', () => {
  const s = store();
  const c = cube('c1', [-8, 0, -8], [8, 16, 8]);
  s.project.cubes.push(c);
  const sample = surfaceSampler(s.project);
  const ramp = ['black', 'dark_gray', 'gray', 'light_gray', 'white'];
  const glow = ['dark_red', 'red', 'orange', 'yellow'];
  const opts: PatternOptions = { pattern: 'cobble', ramp, scale: 5, seed: 3, variation: 0.6, outline: true, bevel: true, density: 0.3, glow: { ramp: glow, amount: 0.5, width: 1.2, upBias: 0.5 } };
  const seen = new Set<string>();
  for (let r = 0; r < 16; r++) for (let col = 0; col < 16; col++) seen.add(sampleMaterial(opts, sample(c, 'north', col, r)));
  for (const v of seen) assert.ok(ramp.includes(v) || glow.includes(v), v);
  assert.ok(seen.has('black'), 'derz çizgisi olmalı');
  assert.ok([...seen].some((v) => glow.includes(v)), 'kızgın çatlak olmalı');
  assert.equal(sampleMaterial(opts, sample(c, 'north', 3, 7)), sampleMaterial(opts, sample(c, 'north', 3, 7)));
});

test('composer: detay > malzeme > düz renk', () => {
  const s = store();
  const c = cube('c1', [0, 0, 0], [2, 1, 1]);
  layerPixels(c, 'material', 'north')[0][0] = 'red';
  layerPixels(c, 'material', 'north')[0][1] = 'red';
  applyRows(c, 'north', ['b'], { b: 'blue' }, [0, 0], false, 'detail');
  s.project.cubes.push(c);
  const px = createComposer(s.project).face(c, 'north');
  assert.deepEqual(px[0][0], [60, 68, 170]); // blue (detay)
  assert.deepEqual(px[0][1], [176, 46, 38]); // red (malzeme)
  assert.deepEqual(createComposer(s.project).face(c, 'south')[0][0], [242, 242, 242]); // düz renk
});

test('shading: sütunun dibindeki zemin pikseli açık köşeden koyu', () => {
  const s = store();
  const floor = cube('f', [-8, 0, -8], [8, 1, 8]);
  const pillar = cube('p', [-1, 1, -1], [1, 9, 1]);
  s.project.cubes.push(floor, pillar);
  s.project.shading = { enabled: true, ao: 1, light: 0, edges: 0 };
  const sh = buildShading(s.project)!;
  // up yüzü: sütun x,z ∈ [-1,1]; (c=9, r=7) ≈ x=1.5, z=-0.5 sütunun hemen yanı; (0,0) uzak köşe
  const near = sh.factor(floor, 'up', 9, 7);
  const far = sh.factor(floor, 'up', 0, 0);
  assert.ok(near < far - 0.1, `yakın ${near} uzak ${far}`);
  assert.equal(far, 1);
});

test('paint_stroke örneklemesi iki küpün yüzeyini birden boyar', () => {
  const s = store();
  const a = cube('a', [0, 0, 0], [4, 4, 4]);
  const b = cube('b', [4, 0, 0], [8, 4, 4]);
  s.project.cubes.push(a, b);
  const sample = surfaceSampler(s.project);
  const opts = { path: [[1, 4, 2], [7, 4, 2]] as Vec3[], width: 1, ramp: ['red', 'yellow'], jitter: 0, seed: 1 };
  const hits = (c: Cube) => {
    let n = 0;
    for (let r = 0; r < 4; r++) for (let col = 0; col < 4; col++) if (sampleStroke(opts, sample(c, 'up', col, r))) n++;
    return n;
  };
  assert.ok(hits(a) > 0 && hits(b) > 0);
  assert.equal(sampleStroke(opts, sample(a, 'down', 1, 1)), undefined);
});

test('shadeStep: gölge çarpanı rampa basamağına yuvarlanır', () => {
  assert.equal(shadeStep(1), 0);
  assert.equal(shadeStep(0.9), 0);
  assert.equal(shadeStep(0.8), -1);
  assert.equal(shadeStep(0.5), -2);
  assert.equal(shadeStep(1.1), 1);
});

test('composer: rampa üyeleri gölgede rampada kalır, glow rampaları gölgelenmez', () => {
  const s = store();
  const floor = cube('f', [-8, 0, -8], [8, 1, 8], { color: 'gray' });
  const pillar = cube('p', [-1, 1, -1], [1, 9, 1], { color: 'red' });
  s.project.cubes.push(floor, pillar);
  s.project.ramps = { stone: ['black', 'dark_gray', 'gray', 'light_gray', 'white'], glow_lava: ['dark_red', 'red', 'orange'] };
  s.project.shading = { enabled: true, ao: 1, light: 0, edges: 0 };
  const comp = createComposer(s.project);
  const rgb = (n: string) => createComposer(s.project, { shading: false }).face(cube('x', [0, 0, 0], [1, 1, 1], { color: n }), 'north')[0][0];
  const allowed = s.project.ramps.stone.map((n) => rgb(n).join());
  const up = comp.face(floor, 'up');
  // sütunun dibindeki koyu pikseller dahil her piksel rampadaki bir renk; en az biri bir basamak koyu
  for (const row of up) for (const px of row) assert.ok(allowed.includes(px.join()), px.join());
  assert.ok(up.flat().some((px) => px.join() === rgb('dark_gray').join()));
  // glow_* rampasındaki renk ortam gölgesinde bile değişmez
  for (const row of comp.face(pillar, 'north')) for (const px of row) assert.deepEqual(px, rgb('red'));
});

test('cobble: en açık köşe yalnız üstündeki derzin altında; yüzün alt kenarında açık nokta yok; derz iki tonlu', () => {
  const s = store();
  const c = cube('c1', [-16, 0, -16], [16, 32, 16]);
  s.project.cubes.push(c);
  const sample = surfaceSampler(s.project);
  const ramp = ['s0', 's1', 's2', 's3', 's4', 's5'];
  const opts: PatternOptions = { pattern: 'cobble', ramp, scale: 6, seed: 5, variation: 0.6, outline: true, bevel: true, density: 0.3 };
  const px: string[][] = [];
  for (let r = 0; r < 32; r++) {
    px.push([]);
    for (let col = 0; col < 32; col++) px[r].push(sampleMaterial(opts, sample(c, 'north', col, r)));
  }
  let lit = 0;
  for (let r = 0; r < 32; r++)
    for (let col = 0; col < 32; col++)
      if (px[r][col] === 's5') {
        lit++;
        assert.ok(r < 30, `(${col},${r}) alt kenarda en açık ton`);
        assert.ok(r > 0 && ['s0', 's1'].includes(px[r - 1][col]), `(${col},${r}) en açık ama üstü derz değil`);
      }
  assert.ok(lit > 5, `ışık köşesi sayısı ${lit}`);
  const flat = px.flat();
  assert.ok(flat.includes('s0') && flat.includes('s1'), 'derz tek renk olmamalı');
});

test('surfaceSampler.step: yüz kenarını aşan adım köşeden dönüp komşu yüzde devam eder', () => {
  const s = store();
  const c = cube('c1', [0, 0, 0], [6, 4, 3]);
  s.project.cubes.push(c);
  const sample = surfaceSampler(s.project);
  const [cols] = faceTexelSize(c, 'north');
  const round = (v: Vec3) => v.map((x) => +x.toFixed(6));
  for (let r = 0; r < 4; r++) {
    // north'un sağı -X: son sütundan bir adım sağ = west yüzünün ikinci sütunu (köşe voxelinden sonra)
    assert.deepEqual(round(sample(c, 'north', cols - 1, r).step(1, 0)), round(sample(c, 'west', 1, r).inner));
    assert.deepEqual(round(sample(c, 'north', 2, r).step(0, 0)), round(sample(c, 'north', 2, r).inner));
  }
});

test('cobble glow.paths: çatlak yolu boyunca derzlerin üstünden tek, kesintisiz çizgi', () => {
  const s = store();
  const c = cube('c1', [-24, 0, -24], [24, 4, 24]);
  s.project.cubes.push(c);
  const sample = surfaceSampler(s.project);
  const ramp = ['s0', 's1', 's2', 's3', 's4', 's5'];
  const glow = ['g0', 'g1', 'g2', 'g3'];
  const opts: PatternOptions = {
    pattern: 'cobble', ramp, scale: 6, seed: 9, variation: 0.6, outline: true, bevel: true, density: 0.3,
    glow: { ramp: glow, amount: 0, width: 4, upBias: 0, paths: [[[-20, 4, 0], [20, 4, 0]]] },
  };
  // up yüzü: sütun = x (+X sağ), satır = z; yol z=0 boyunca (satır 24)
  let covered = 0;
  for (let col = 6; col < 42; col++) {
    let n = 0;
    for (let r = 0; r < 48; r++) {
      const v = sampleMaterial(opts, sample(c, 'up', col, r));
      if (!glow.includes(v)) continue;
      n++;
      assert.ok(Math.abs(r + 0.5 - 24) < 4.5, `(${col},${r}) yoldan uzak kızgın piksel`);
      // kızgın piksel derz yerine geçer: aynı kurallarla glow'suz örnek derz rengidir
      assert.ok(['s0', 's1'].includes(sampleMaterial({ ...opts, glow: undefined }, sample(c, 'up', col, r))));
    }
    if (n) covered++;
    assert.ok(n <= 4, `sütun ${col}: ${n} kızgın piksel (halka/kalın çizgi)`);
  }
  assert.ok(covered >= 30, `yolun ${covered}/36 sütununda çatlak var`);
});

test('composer: 6 tonlu rampada taş gölgede derz tonuna inmez, derz en koyuya iner', () => {
  const s = store();
  const block = cube('b', [0, 8, 0], [4, 12, 4], { color: 'gray' });
  layerPixels(block, 'material', 'down')[0][0] = 'dark_gray';
  s.project.cubes.push(block);
  s.project.ramps = { stone: ['black', 'dark_gray', 'gray', 'stone', 'light_gray', 'white'] };
  s.project.shading = { enabled: true, ao: 0, light: 1, edges: 0 };
  const f = buildShading(s.project)!.factor(block, 'down', 1, 1);
  assert.ok(shadeStep(f) < 0, `alt yüz kararmalı (${f})`);
  const rgb = (n: string) => createComposer(s.project, { shading: false }).face(cube('x', [0, 0, 0], [1, 1, 1], { color: n }), 'north')[0][0];
  const down = createComposer(s.project).face(block, 'down');
  assert.deepEqual(down[1][1], rgb('gray'));
  assert.deepEqual(down[0][0], rgb('black'));
});

test('textureStats: koyu piksel, sıcak blok ve düz çizgi ölçülür', () => {
  const k: [number, number, number] = [10, 10, 10];
  const g: [number, number, number] = [128, 128, 128];
  const r: [number, number, number] = [220, 30, 20];
  const face = [
    [r, r, r, r, g],
    [r, r, g, g, g],
    [k, g, g, g, g],
  ];
  const out = textureStats([face]);
  assert.match(out, /3 renk/);
  assert.match(out, /çok koyu %6\.7/);
  assert.match(out, /2x2 aynı renk blok %16\.7/); // 6 sıcak pikselden biri 2x2 bloğun sol üstü
  assert.match(out, /çizgisi 4px/);
  // düz alan: yalnız 2x2 bloğun parçası olan pikseller sayılır (sağ alttaki gri 3x2 = 6 px; soldaki tek gri sayılmaz)
  assert.match(out, /en büyük düz tek renk alan 6px/);
});
