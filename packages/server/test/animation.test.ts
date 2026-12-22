import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { evaluateChannel, evaluatePose, toBedrockValue, type Keyframe } from '@barm3/shared';
import { ProjectStore, validateProject } from '../src/store.js';
import { exportProject } from '../src/export/index.js';
import { buildAnimationJson } from '../src/export/geckolib.js';

const k = (time: number, z: number, easing?: Keyframe['easing']): Keyframe => ({ time, value: [0, 0, z], ...(easing ? { easing } : {}) });
const at = (keys: Keyframe[], t: number) => evaluateChannel(keys, t, [0, 0, 0])[2];

test('evaluateChannel: lineer, uçlar, step ve easing', () => {
  const keys = [k(0, 0), k(1, 10), k(2, 0, 'step')];
  assert.equal(at(keys, -1), 0);
  assert.equal(at(keys, 0.5), 5);
  assert.equal(at(keys, 1.5), 10); // step: önceki değer korunur
  assert.equal(at(keys, 2), 0);
  assert.equal(at(keys, 5), 0);
  const eased = [k(0, 0), k(1, 10, 'easeInQuad')];
  assert.equal(at(eased, 0.5), 2.5);
});

test('evaluateChannel: catmullrom sadece işaretli kareye giren geçişte (GeckoLib)', () => {
  const keys = [k(0, 0), k(0.5, 10, 'catmullrom'), k(1, 4), k(1.5, 20)];
  assert.equal(+at(keys, 0.25).toFixed(3), 5.375); // catmullrom
  assert.equal(at(keys, 0.75), 7); // lineer (bitiş karesi işaretsiz)
});

test('evaluatePose: döngü başa sarar, once sonda kalır', () => {
  const anim = { name: 'a', length: 1, loop: 'loop' as const, tracks: { arm: { rotation: [k(0, 0), k(1, 10)] } } };
  assert.equal(evaluatePose(anim, 1.5).arm.rotation[2], 5);
  assert.equal(evaluatePose({ ...anim, loop: 'once' }, 1.5).arm.rotation[2], 10);
  assert.deepEqual(evaluatePose(anim, 0.2).arm.scale, [1, 1, 1]);
});

test('toBedrockValue: Blockbench ile ölçülen işaret kuralı', () => {
  assert.deepEqual(toBedrockValue('rotation', [30, 20, 10]), [-30, -20, 10]);
  assert.deepEqual(toBedrockValue('position', [2, 3, 4]), [-2, 3, 4]);
  assert.deepEqual(toBedrockValue('scale', [2, 1, 1]), [2, 1, 1]);
});

function animStore() {
  const s = new ProjectStore(mkdtempSync(path.join(tmpdir(), 'barm3-')));
  s.create('golem', 'geckolib_entity', 'test');
  s.mutate('setup', (p) => {
    p.bones.push({ name: 'arm', parent: 'root', pivot: [5, 20, 0], rotation: [0, 0, 0] });
    p.cubes.push({ id: 'c1', name: 'arm', bone: 'arm', from: [4, 8, -1], to: [6, 20, 1], color: 'stone', voxel: false });
    p.animations = [
      {
        name: 'swing',
        length: 1,
        loop: 'loop',
        tracks: { arm: { rotation: [k(0, 0), k(0.5, 30, 'catmullrom'), k(1, 0, 'easeInOutSine')], position: [{ time: 0.5, value: [1, 2, 3], easing: 'step' }] } },
      },
    ];
  });
  return s;
}

test('GeckoLib animation.json: anahtar sırası, işaret, easing/lerp_mode/pre-post', () => {
  const s = animStore();
  const json = buildAnimationJson(s.project) as { animations: Record<string, any> };
  const a = json.animations['animation.golem.swing'];
  assert.equal(a.loop, true);
  assert.equal(a.animation_length, 1);
  const rot = a.bones.arm.rotation;
  assert.deepEqual(Object.keys(rot), ['0.0', '0.5', '1.0']); // tam sayılar başa dizilmesin
  assert.deepEqual(rot['0.5'], { post: [0, 0, 30], lerp_mode: 'catmullrom' });
  assert.deepEqual(rot['1.0'], { vector: [0, 0, 0], easing: 'easeInOutSine' });
  // tek kare step: önceki kare yok → düz değer; x işareti çevrilir
  assert.deepEqual(a.bones.arm.position['0.5'], [-1, 2, 3]);
});

test('animasyon doğrulama: olmayan kemik ve süre dışı kare hata verir; Java formatında animasyon yok', () => {
  const s = animStore();
  const p = structuredClone(s.project);
  p.animations![0].tracks.ghost = { rotation: [k(0, 1)] };
  p.animations![0].tracks.arm.rotation!.push(k(3, 0));
  const errors = validateProject(p);
  assert.ok(errors.some((e) => e.includes('ghost')));
  assert.ok(errors.some((e) => e.includes('geçersiz kare')));
  const j = structuredClone(s.project);
  j.type = 'java_block';
  j.bones = [];
  j.cubes = [];
  assert.ok(validateProject(j).some((e) => e.includes('desteklenmez')));
});

test('dışa aktarım: animation.json ve bbmodel animasyonları yazılır', async () => {
  const s = animStore();
  const dir = mkdtempSync(path.join(tmpdir(), 'barm3-exp-'));
  await exportProject(s.project, dir, ['minecraft', 'bbmodel']);
  const anim = JSON.parse(readFileSync(path.join(dir, 'assets/test/geckolib/animations/golem.animation.json'), 'utf8'));
  assert.ok(anim.animations['animation.golem.swing']);
  const bb = JSON.parse(readFileSync(path.join(dir, 'golem.bbmodel'), 'utf8'));
  const animator = Object.values(bb.animations[0].animators)[0] as { name: string; keyframes: Array<{ channel: string; interpolation: string; data_points: Array<{ z: string }> }> };
  assert.equal(animator.name, 'arm');
  // Blockbench outliner'daki kemik uuid'si ile eşleşmeli
  const armGroup = bb.outliner[0].children.find((c: { name?: string }) => c.name === 'arm');
  assert.ok(armGroup && bb.animations[0].animators[armGroup.uuid]);
  assert.equal(animator.keyframes.find((kf) => kf.channel === 'rotation' && kf.data_points[0].z === '30')!.interpolation, 'catmullrom');
});
