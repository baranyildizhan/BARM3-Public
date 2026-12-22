#!/usr/bin/env node
/**
 * Haradur animasyonlarını üretir ve BARM3 proje dosyasına (animations) yazar.
 *
 *   node examples/haradur/build_animations.mjs [proje.barm3.json]
 *
 * Yöntem:
 * - Gövde, kollar ve kalkan elle yazılmış parametre izlerinden (zaman → poz, easing) gelir.
 * - Bacaklar IK ile çözülür: kalça nereye giderse gitsin ayak hedefte kalır, taban yere girmez.
 * - Kafa ve kalkan dünya yönüyle verilir (gövde dönerken kafa hedefe kilitli kalır, kalkan dik durur).
 * - Zincir ve top fizikle simüle edilir (3 halkalı sarkaç: yerçekimi, zemin ve gövde çarpışması),
 *   sonra kemik dönüşlerine çevrilir. Kumaş ve tasetler yaylı sarkaç gibi gecikmeli sallanır.
 * - Hepsi 30 kare/sn örneklenip doğrusal gereksiz kareler atılır.
 *
 * Koordinat kuralı BARM3 ile aynı: +X dönüşü sarkan ucu öne (-Z) kaldırır, +Y dönüşü önü canlının soluna (-X)
 * çevirir, +Z dönüşü sarkan ucu canlının sağına (+X) açar. Canlının sağı +X (gürz kolu), solu -X (kalkan).
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as THREE from 'three';

const here = path.dirname(fileURLToPath(import.meta.url));
const { boneMatrix } = await import(pathToFileURL(path.resolve(here, '../../packages/shared/dist/index.js')).href);

const file = process.argv[2] ?? path.join(here, 'haradur.barm3.json');
const project = JSON.parse(readFileSync(file, 'utf8'));
const bone = Object.fromEntries(project.bones.map((b) => [b.name, b]));

// ---------- matematik ----------
const DEG = Math.PI / 180;
const FPS = 30;
const SUB = 8; // fizik alt adımı (240 Hz)
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const V3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const AX = new THREE.Vector3(1, 0, 0);
const AY = new THREE.Vector3(0, 1, 0);
const AZ = new THREE.Vector3(0, 0, 1);
const DOWN = new THREE.Vector3(0, -1, 0);
const qRot = (r) => new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0] * DEG, r[1] * DEG, r[2] * DEG, 'ZYX'));
const rotQ = (q) => {
  const e = new THREE.Euler().setFromQuaternion(q, 'ZYX');
  return [e.x / DEG, e.y / DEG, e.z / DEG];
};
const qAxis = (axis, deg) => new THREE.Quaternion().setFromAxisAngle(axis, deg * DEG);
/** Dünya yönü: önce yuvarlanma (Z), sonra eğim (X), sonra sapma (Y). */
const qWorld = ([pitch, yaw, roll]) => qAxis(AY, yaw).multiply(qAxis(AX, pitch)).multiply(qAxis(AZ, roll));
const worldQuat = (m) => {
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  m.decompose(p, q, s);
  return q;
};

// ---------- parametre izleri ----------
const c1 = 1.70158;
const EASE = {
  lin: (x) => x,
  in2: (x) => x * x,
  out2: (x) => 1 - (1 - x) ** 2,
  io2: (x) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2),
  in: (x) => x ** 3,
  out: (x) => 1 - (1 - x) ** 3,
  io: (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2),
  in4: (x) => x ** 4,
  out4: (x) => 1 - (1 - x) ** 4,
  back: (x) => 1 + (c1 + 1) * (x - 1) ** 3 + c1 * (x - 1) ** 2,
};
const mix = (a, b, x) => (typeof a === 'number' ? a + (b - a) * x : a.map((v, i) => v + ((b[i] ?? 0) - v) * x));
/** keys: [zaman, değer, easing?] (easing o kareye GİREN geçiş). */
function K(keys) {
  return (t) => {
    if (t <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) {
      if (t <= keys[i][0]) {
        const [t0, v0] = keys[i - 1];
        const [t1, v1, e = 'io'] = keys[i];
        return mix(v0, v1, EASE[e]((t - t0) / (t1 - t0)));
      }
    }
    return keys[keys.length - 1][1];
  };
}
/** 0→1→0 zarf: attack süresinde çıkar, hold kadar kalır, release süresinde iner. */
function bump(t, t0, attack, hold, release) {
  const x = t - t0;
  if (x <= 0) return 0;
  if (x < attack) return EASE.out(x / attack);
  if (x < attack + hold) return 1;
  if (x < attack + hold + release) return 1 - EASE.io((x - attack - hold) / release);
  return 0;
}
/** Sönümlenen titreme (darbe sonrası). */
const shake = (t, t0, dur, freq) => (t < t0 || t > t0 + dur ? 0 : Math.sin((t - t0) * freq * 2 * Math.PI) * (1 - (t - t0) / dur) ** 2);
const add = (a, b) => a.map((v, i) => v + b[i]);

// ---------- temel duruş (ölü, kambur, tetikte) ----------
const BASE = {
  hipsPos: [0, -1.0, 0.8],
  hipsRot: [-2, 0, 0],
  torso: [-6, 3, -2],
  head: [-5, 0, 8], // dünya: eğim, sapma, yatma
  headAdd: [0, 0, 0],
  armR: [10, -8, 6],
  foreR: [16, 0, 0],
  wristR: [-8, 0, 0],
  armL: [10, 6, -6],
  foreL: [16, 0, 0], // dirsek bükümü, üst kol ekseninde dönme
  shield: [0, -35, 0], // dünya: eğim, sapma (-90 = öne bakar, 0 = sola bakar), yatma
  footR: [0.8, 0, 0.5, -6, 0], // dx, dy, dz, sapma, eğim
  footL: [-0.8, 0, -0.5, 8, 0],
};

// ---------- poz çözücü ----------
const HIP = { R: V3(bone.leg_right.pivot), L: V3(bone.leg_left.pivot) };
const L1 = bone.leg_right.pivot[1] - bone.shin_right.pivot[1]; // uyluk
const ANKLE = bone.foot_right.pivot[1]; // bileğin yerden yüksekliği
const L2 = bone.shin_right.pivot[1] - ANKLE; // diz → bilek
const TOE = new THREE.Vector3(0, -ANKLE, -8); // tabanın burun ucu (bileğe göre)
const HEEL = new THREE.Vector3(0, -ANKLE, 3); // topuk

/** İki kemikli bacak IK'sı: kalça H, bilek hedefi A, ayağın sapması. Diz hep ayağın baktığı yöne bükülür. */
function solveLeg(H, A, yawDeg) {
  const v = A.clone().sub(H);
  let D = v.length();
  const Dmax = L1 + L2 - 0.002;
  if (D > Dmax) {
    v.multiplyScalar(Dmax / D);
    D = Dmax;
  }
  const d = v.clone().divideScalar(D);
  const y = yawDeg * DEG;
  const th = Math.asin(clamp(-d.z / Math.cos(y), -1, 1));
  const xp = -Math.sin(th) * Math.sin(y);
  const yp = -Math.cos(th);
  let psi = Math.atan2(d.y, d.x) - Math.atan2(yp, xp);
  psi = Math.atan2(Math.sin(psi), Math.cos(psi));
  const alpha = Math.acos(clamp((L1 * L1 + D * D - L2 * L2) / (2 * L1 * D), -1, 1));
  const knee = Math.PI - Math.acos(clamp((L1 * L1 + L2 * L2 - D * D) / (2 * L1 * L2), -1, 1));
  return { thigh: [(th + alpha) / DEG, yawDeg, psi / DEG], knee: knee / DEG };
}

const P1 = V3(bone.chain_1.pivot);
const P2 = V3(bone.chain_2.pivot);
const P3 = V3(bone.flail_ball.pivot);
const LEN = [P1.y - P2.y, P2.y - P3.y, 4]; // zincir 1, zincir 2, top merkezi
const REST = Object.fromEntries(project.bones.map((b) => [b.name, b.rotation]));

/** Kalkanın normali (dinlenmede ön kola göre) ve uzun ekseni. */
const Q_SHIELD_REST = qRot(REST.shield);
const N_SHIELD = new THREE.Vector3(-1, 0, 0).applyQuaternion(Q_SHIELD_REST);
const U_SHIELD = new THREE.Vector3(0, 1, 0).applyQuaternion(Q_SHIELD_REST);
const polar = (v) => Math.atan2(-v.z, v.x);
/**
 * qArm: üst kolun dünya yönü. foreL = [büküm, üst kol ekseninde dönme]. shield = istenen dünya yönü [eğim, sapma, yatma].
 * Döner: ön kol ve kalkan kemiklerinin animasyon dönüşleri, kalkan normalinin istenen yönden sapması (derece).
 */
function shieldSolve(qArm, foreL, shield) {
  const [flex, tau = 0] = foreL;
  const qElbow = qAxis(AY, tau).multiply(qAxis(AX, flex));
  const qW0 = qArm.clone().multiply(qElbow); // bilek çevirmesiz ön kol
  const qDes = qWorld(shield);
  const nDes = new THREE.Vector3(-1, 0, 0).applyQuaternion(qDes);
  // bilek çevirme: kalkan normalinin ön kol eksenine dik bileşeni istenen yöne dönsün
  const nL = nDes.clone().applyQuaternion(qW0.clone().invert());
  const rho = Math.hypot(nL.x, nL.z) < 1e-4 ? 0 : (polar(nL) - polar(N_SHIELD)) / DEG;
  const qFore = qElbow.clone().multiply(qAxis(AY, rho));
  const qFw = qArm.clone().multiply(qFore);
  // kalkan kendi düzleminde döner: uzun ekseni istenen "yukarı"ya en yakın dursun
  const nW = N_SHIELD.clone().applyQuaternion(qFw);
  const uW = U_SHIELD.clone().applyQuaternion(qFw);
  const uDes = new THREE.Vector3(0, 1, 0).applyQuaternion(qDes);
  const uT = uDes.clone().addScaledVector(nW, -uDes.dot(nW));
  let sigma = 0;
  if (uT.lengthSq() > 1e-6) {
    uT.normalize();
    sigma = Math.atan2(new THREE.Vector3().crossVectors(uW, uT).dot(nW), uW.dot(uT)) / DEG;
  }
  const eS = rotQ(qAxis(N_SHIELD, sigma).multiply(Q_SHIELD_REST));
  return {
    forearm: rotQ(qFore),
    shield: eS.map((v, k) => v - REST.shield[k]),
    miss: Math.acos(clamp(nW.dot(nDes), -1, 1)) / DEG,
  };
}
/** Kalkanı istenen yöne en iyi çeviren üst kol dönmesi (anahtar pozlar için). */
function bestTau(P) {
  const pose = {};
  for (const [name, rotation, position] of [['hips', P.hipsRot, P.hipsPos], ['torso', P.torso, [0, 0, 0]], ['arm_left', P.armL, [0, 0, 0]]])
    pose[name] = { rotation, position, scale: [1, 1, 1] };
  const qArm = worldQuat(boneMatrix(project, 'arm_left', true, pose));
  let best = 0;
  let cost = Infinity;
  for (let tau = -115; tau <= 45; tau += 1) {
    const c = shieldSolve(qArm, [P.foreL[0], tau], P.shield).miss + 0.03 * Math.abs(tau);
    if (c < cost) {
      cost = c;
      best = tau;
    }
  }
  return best;
}

let maxMiss = 0;
/** Parametrelerden kemik pozu (zincir ve kumaş hariç). */
function solve(P) {
  const pose = {};
  const set = (name, rotation = [0, 0, 0], position = [0, 0, 0]) => (pose[name] = { rotation, position, scale: [1, 1, 1] });
  set('hips', P.hipsRot, P.hipsPos);
  set('torso', P.torso);
  // kafa: dünya yönü
  const qTorso = worldQuat(boneMatrix(project, 'torso', true, pose));
  set('head', add(rotQ(qTorso.clone().invert().multiply(qWorld(P.head))), P.headAdd ?? [0, 0, 0]));
  // kollar
  set('arm_right', P.armR);
  set('forearm_right', P.foreR);
  set('flail', P.wristR);
  // sol kol + kalkan: kalkan ön kolun dış yüzüne kayışla bağlıdır, yönünü kol belirler.
  //   foreL = [dirsek bükümü, üst kol ekseni etrafında dönme]; ön kolun kendi ekseninde dönmesi (bilek çevirme)
  //   kalkanın istenen yönüne göre hesaplanır; kalkan yalnız kendi düzleminde döner (dik dursun diye).
  set('arm_left', P.armL);
  const qArmL = worldQuat(boneMatrix(project, 'arm_left', true, pose));
  const sh = shieldSolve(qArmL, P.foreL, P.shield);
  set('forearm_left', sh.forearm);
  set('shield', sh.shield);
  maxMiss = Math.max(maxMiss, sh.miss);
  // omuzluklar kolun dönüşünün bir kısmını izler
  for (const [side, k, max] of [['right', 0.3, 32], ['left', 0.25, 26]]) {
    const rest = qRot(REST[`arm_${side}`]);
    const total = qRot(add(REST[`arm_${side}`], side === 'right' ? P.armR : P.armL));
    const rel = total.multiply(rest.invert());
    const ang = 2 * Math.acos(clamp(Math.abs(rel.w), -1, 1)) / DEG;
    const f = ang > 1e-3 ? Math.min(k, max / ang) : k;
    set(`pauldron_${side}`, rotQ(new THREE.Quaternion().slerp(rel, f)));
  }
  // bacaklar: IK. Ayak [dx, dy, dz, sapma, eğim]: eğim > 0 burun kalkar (topuk basar), < 0 topuk kalkar (burun basar)
  const mh = boneMatrix(project, 'hips', true, pose);
  const legs = {};
  for (const [side, F] of [['right', P.footR], ['left', P.footL]]) {
    const pivot = side === 'right' ? HIP.R : HIP.L;
    const H = pivot.clone().applyMatrix4(mh);
    const pitch = F[4] ?? 0;
    const qFoot = qAxis(AY, F[3]).multiply(qAxis(AX, pitch));
    const contact = pitch < 0 ? TOE : HEEL; // yerde kalan nokta
    const A = new THREE.Vector3(pivot.x + F[0], ANKLE + F[1], pivot.z + F[2])
      .add(contact.clone().applyQuaternion(qAxis(AY, F[3])))
      .sub(contact.clone().applyQuaternion(qFoot));
    const s = solveLeg(H, A, F[3]);
    set(`leg_${side}`, s.thigh, H.clone().sub(pivot).toArray());
    set(`shin_${side}`, [-s.knee, 0, 0]);
    const qShin = qRot(s.thigh).multiply(qRot([-s.knee, 0, 0]));
    set(`foot_${side}`, rotQ(qShin.invert().multiply(qFoot)));
    legs[side] = s;
  }
  return { pose, legs, qHips: worldQuat(mh), mh };
}

// ---------- zincir + top fiziği ----------
const GRAV = 230;
const BALL_R = 4.2;
function chainInit(S) {
  const A = P1.clone().applyMatrix4(boneMatrix(project, 'flail', true, S.pose));
  const x = [A.clone().add(V3([0, -LEN[0], 0])), A.clone().add(V3([0, -LEN[0] - LEN[1], 0])), A.clone().add(V3([0, -LEN[0] - LEN[1] - LEN[2], 0]))];
  return { A, x, prev: x.map((v) => v.clone()), q: [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()], d: [DOWN.clone(), DOWN.clone(), DOWN.clone()] };
}
const W = [1 / 1.0, 1 / 1.2, 1 / 4.0]; // ters kütle (halkalar gerçekte daha hafif; bu oran kısıt çözücüsünü kararlı tutar)
let maxStretch = 0;
function chainStep(c, S, dt, damping, ground = [0, 0]) {
  const A = P1.clone().applyMatrix4(boneMatrix(project, 'flail', true, S.pose));
  c.A = A;
  const keep = Math.max(0, 1 - damping * dt);
  for (let i = 0; i < 3; i++) {
    const v = c.x[i].clone().sub(c.prev[i]).multiplyScalar(keep);
    c.prev[i].copy(c.x[i]);
    c.x[i].add(v).addScaledVector(DOWN, GRAV * dt * dt);
  }
  const axis = V3(bone.hips.pivot).applyMatrix4(S.mh);
  const headC = new THREE.Vector3(0, bone.head.pivot[1] + 5, 0).applyMatrix4(boneMatrix(project, 'head', true, S.pose));
  const minY = [0.8, 1.0, BALL_R];
  const touched = [false, false, false];
  for (let it = 0; it < 40; it++) {
    // uzunluk kısıtları
    for (let i = 0; i < 3; i++) {
      const a = i === 0 ? A : c.x[i - 1];
      const wa = i === 0 ? 0 : W[i - 1];
      const wb = W[i];
      const d = c.x[i].clone().sub(a);
      const len = d.length() || 1e-6;
      const diff = (len - LEN[i]) / len;
      if (i > 0) a.addScaledVector(d, (wa / (wa + wb)) * diff);
      c.x[i].addScaledVector(d, (-wb / (wa + wb)) * diff);
    }
    // zemin
    for (let i = 0; i < 3; i++)
      if (c.x[i].y < minY[i]) {
        c.x[i].y = minY[i];
        touched[i] = true;
      }
    // gövde: top bacakların/gövdenin içinden geçmesin (dikey silindir) + kafa (küre)
    const b = c.x[2];
    const hd = b.clone().sub(headC);
    if (hd.length() < 12.5) b.copy(headC).addScaledVector(hd.normalize(), 12.5);
    if (b.y < axis.y + 27) {
      const dx = b.x - axis.x;
      const dz = b.z - axis.z;
      const r = Math.hypot(dx, dz);
      const R = 11.5;
      if (r < R) {
        const s = R / (r || 1e-6);
        b.x = axis.x + dx * s;
        b.z = axis.z + dz * s;
      }
    }
  }
  for (let i = 0; i < 3; i++) maxStretch = Math.max(maxStretch, Math.abs(c.x[i].distanceTo(i === 0 ? A : c.x[i - 1]) - LEN[i]));
  // zemine değen parça: sürtünme (zemin canlıya göre ground hızıyla kayar) ve topta hafif sekme
  for (let i = 0; i < 3; i++) {
    if (!touched[i]) continue;
    const mu = 0.07;
    const gx = ground[0] * dt;
    const gz = ground[1] * dt;
    c.prev[i].x = c.x[i].x - (gx + (c.x[i].x - c.prev[i].x - gx) * (1 - mu));
    c.prev[i].z = c.x[i].z - (gz + (c.x[i].z - c.prev[i].z - gz) * (1 - mu));
    const fall = c.prev[i].y - minY[i];
    if (fall > 0) c.prev[i].y = minY[i] - (i === 2 ? 0.22 : 0) * fall;
    // top yere hızla çakılırsa saplanır: geri sekip ayaklarına doğru kaymaz
    if (i === 2 && c.x[2].distanceTo(c.prev[2]) / dt > 250) {
      c.prev[2].copy(c.x[2]);
      c.slam = true;
    }
  }
}
/** Simülasyon durumundan zincir kemiklerinin yerel dönüşleri. transport: dönme sürekliliği için yön aktarımı. */
function chainPose(c, S, pose, transport, rest = 0) {
  const pts = [c.A, ...c.x].map((v) => v.clone());
  if (rest > 0) {
    // dinlenme: sap ucundan dümdüz aşağı sarkar
    let y = 0;
    for (let i = 1; i <= 3; i++) {
      y += LEN[i - 1];
      pts[i].lerp(c.A.clone().add(new THREE.Vector3(0, -y, 0)), rest);
    }
  }
  let qParent = worldQuat(boneMatrix(project, 'flail', true, S.pose));
  const names = ['chain_1', 'chain_2', 'flail_ball'];
  for (let i = 0; i < 3; i++) {
    const d = pts[i + 1].clone().sub(pts[i]).normalize();
    if (transport) c.q[i].premultiply(new THREE.Quaternion().setFromUnitVectors(c.d[i], d));
    else c.q[i].setFromUnitVectors(DOWN, d);
    c.d[i].copy(d);
    const e = rotQ(qParent.clone().invert().multiply(c.q[i]));
    pose[names[i]] = { rotation: e.map((v, k) => v - REST[names[i]][k]), position: [0, 0, 0], scale: [1, 1, 1] };
    qParent = c.q[i];
  }
}

// ---------- kumaş ve tasetler (yaylı sarkaç) ----------
const CLOTH = [
  { name: 'loincloth', w: 15, z: 0.38, kind: 'front' },
  { name: 'cloth_back', w: 13, z: 0.34, kind: 'back' },
  { name: 'tasset_right', w: 24, z: 0.55, kind: 'side', side: 'right' },
  { name: 'tasset_left', w: 24, z: 0.55, kind: 'side', side: 'left' },
];
function clothTarget(cl, S, st) {
  const qInv = S.qHips.clone().invert();
  const g = new THREE.Vector3(0, -GRAV, 0).sub(st.acc).applyQuaternion(qInv);
  const hangX = clamp(Math.atan2(-g.z, -g.y) / DEG, -55, 55);
  const hangZ = clamp(Math.atan2(g.x, -g.y) / DEG, -40, 40);
  // uyluğun kalçaya göre öne açısı
  const rel = (side) => {
    const dir = DOWN.clone().applyQuaternion(qRot(S.pose[`leg_${side}`].rotation)).applyQuaternion(qInv);
    return Math.atan2(-dir.z, -dir.y) / DEG;
  };
  const pr = rel('right');
  const pl = rel('left');
  if (cl.kind === 'front') return [Math.max(hangX, 0.6 * Math.max(pr, pl) - 3), hangZ * 0.6];
  if (cl.kind === 'back') return [Math.min(hangX, 0.75 * Math.min(pr, pl) + 3), hangZ * 0.6];
  const p = cl.side === 'right' ? pr : pl;
  const z = hangZ * 0.4;
  return [Math.max(hangX * 0.5, 0.9 * p - 4), cl.side === 'right' ? Math.max(-2, z) : Math.min(2, z)];
}
function clothInit(S) {
  return CLOTH.map((cl) => {
    const piv = V3(bone[cl.name].pivot).applyMatrix4(S.mh);
    const st = { p0: piv.clone(), p1: piv.clone(), acc: new THREE.Vector3(), a: [0, 0], v: [0, 0] };
    st.a = clothTarget(cl, S, st);
    return st;
  });
}
function clothStep(states, S, dt) {
  CLOTH.forEach((cl, i) => {
    const st = states[i];
    const piv = V3(bone[cl.name].pivot).applyMatrix4(S.mh);
    const acc = piv.clone().sub(st.p1).sub(st.p1.clone().sub(st.p0)).divideScalar(dt * dt);
    acc.clampLength(0, 3 * GRAV);
    st.acc.lerp(acc, Math.min(1, dt / 0.035));
    st.p0.copy(st.p1);
    st.p1.copy(piv);
    const tgt = clothTarget(cl, S, st);
    for (let k = 0; k < 2; k++) {
      st.v[k] += (cl.w * cl.w * (tgt[k] - st.a[k]) - 2 * cl.z * cl.w * st.v[k]) * dt;
      st.a[k] += st.v[k] * dt;
    }
  });
}

// ---------- pişirme: örnekle, simüle et, kareleri yaz ----------
function unwrapSeries(series) {
  // Euler sürekliliği: 360° sarmaları ve eşdeğer (x+180, 180-y, z+180) çözümü arasından öncekine yakın olanı seç
  for (let i = 1; i < series.length; i++) {
    const prev = series[i - 1];
    const cands = [series[i], [series[i][0] + 180, 180 - series[i][1], series[i][2] + 180]].map((c) =>
      c.map((v, k) => v - 360 * Math.round((v - prev[k]) / 360)),
    );
    const cost = (c) => c.reduce((s, v, k) => s + Math.abs(v - prev[k]), 0);
    series[i] = cost(cands[0]) <= cost(cands[1]) ? cands[0] : cands[1];
  }
}
function reduce(times, series, eps) {
  const n = series.length;
  const keep = [0];
  let i = 0;
  while (i < n - 1) {
    let j = Math.min(n - 1, i + 1);
    for (let cand = i + 2; cand < n; cand++) {
      let ok = true;
      for (let m = i + 1; m < cand && ok; m++) {
        const x = (times[m] - times[i]) / (times[cand] - times[i]);
        for (let k = 0; k < 3; k++) if (Math.abs(series[i][k] + (series[cand][k] - series[i][k]) * x - series[m][k]) > eps) ok = false;
      }
      if (!ok) break;
      j = cand;
    }
    keep.push(j);
    i = j;
  }
  return keep;
}
const r2 = (v) => Math.round(v * 100) / 100;

function bake({ name, length, loop, fn, damping = () => 0.55, cycles = loop ? 5 : 1, ground = [0, 0], blendOut = 0.3, hits = [], kicks = [] }) {
  const N = Math.round(length * FPS);
  const dt = 1 / (FPS * SUB);
  const timeOf = (tt) => (loop ? tt % length : Math.min(tt, length));
  let S = solve(fn(0));
  const chain = chainInit(S);
  const cloth = clothInit(S);
  const frames = [];
  const stats = { ballMinY: Infinity, ballMaxY: -Infinity, ballMaxSpeed: 0, footMinY: Infinity, impact: null };
  const total = N * cycles;
  for (let f = 0; f <= total; f++) {
    if (f >= total - N) {
      const pose = { ...S.pose };
      const tf = (f - (total - N)) / FPS;
      chainPose(chain, S, pose, !loop, loop ? 0 : EASE.io2(clamp((tf - (length - blendOut)) / blendOut, 0, 1)));
      CLOTH.forEach((cl, i) => (pose[cl.name] = { rotation: [cloth[i].a[0], 0, cloth[i].a[1]], position: [0, 0, 0], scale: [1, 1, 1] }));
      frames.push({ pose, ball: chain.x[2].clone(), A: chain.A.clone() });
      stats.ballMinY = Math.min(stats.ballMinY, chain.x[2].y);
      stats.ballMaxY = Math.max(stats.ballMaxY, chain.x[2].y);
    }
    if (f === total) break;
    for (let s = 0; s < SUB; s++) {
      const t = timeOf((f * SUB + s + 1) * dt);
      S = solve(fn(t));
      const before = chain.x[2].clone();
      chainStep(chain, S, dt, damping(t), ground);
      // sıçrama: yerde sürüklenen top pürüze takılıp zıplar
      for (const [tk, v] of kicks)
        if (t - dt < tk && tk <= t && chain.x[2].y < BALL_R + 0.6) chain.prev[2].addScaledVector(V3(v), -dt);
      // darbe: top hedefe çarpar, hızının çoğunu kaybeder
      for (const [th, keepV] of hits)
        if (t - dt < th && th <= t) chain.x.forEach((x, i) => chain.prev[i].copy(x).addScaledVector(x.clone().sub(chain.prev[i]), -keepV));
      const speed = chain.x[2].distanceTo(before) / dt;
      if (f >= total - N) {
        stats.ballMaxSpeed = Math.max(stats.ballMaxSpeed, speed);
        if (!stats.impact && chain.slam) stats.impact = { t: r2(t), x: r2(chain.x[2].x), z: r2(chain.x[2].z), speed: Math.round(speed) };
      }
      clothStep(cloth, S, dt);
    }
  }
  // izler
  const times = frames.map((_, i) => Math.round((i / FPS) * 10000) / 10000);
  const tracks = {};
  for (const b of project.bones.map((x) => x.name)) {
    for (const channel of ['rotation', 'position']) {
      if (!frames[0].pose[b]) continue;
      const series = frames.map((fr) => [...fr.pose[b][channel]]);
      if (channel === 'rotation') {
        // ilk kareyi 0'a yakın sar
        series[0] = series[0].map((v) => v - 360 * Math.round(v / 360));
        unwrapSeries(series);
      }
      if (loop) {
        // döngü dikişi: son kare ilk kareye eşitlenir, fark döngüye yayılır
        const last = series[series.length - 1];
        const diff = series[0].map((v, k) => v - last[k]);
        series.forEach((v, i) => v.forEach((_, k) => (v[k] += diff[k] * (i / (series.length - 1)))));
      }
      const eps = channel === 'rotation' ? 0.2 : 0.03;
      const flat = series.every((v) => v.every((x, k) => Math.abs(x - series[0][k]) < eps));
      if (flat && series[0].every((x) => Math.abs(x) < eps)) continue;
      const keep = flat ? [0] : reduce(times, series, eps);
      ((tracks[b] ??= {})[channel] = keep.map((i) => ({ time: times[i], value: series[i].map(r2) })));
    }
  }
  const stretch = maxStretch;
  maxStretch = 0;
  const miss = maxMiss;
  maxMiss = 0;
  const keys = Object.values(tracks).reduce((s, t) => s + (t.rotation?.length ?? 0) + (t.position?.length ?? 0), 0);
  console.log(
    `${name}: ${length}s ${loop ? 'loop' : 'once'}, ${keys} kare | top y ${r2(stats.ballMinY)}..${r2(stats.ballMaxY)}, en yüksek hız ${Math.round(stats.ballMaxSpeed)} birim/sn, zincir uzaması ≤ ${stretch.toFixed(2)}, kalkan yön sapması ≤ ${miss.toFixed(0)}°` +
      (stats.impact ? ` | yere çarpma t=${stats.impact.t}s (x ${stats.impact.x}, z ${stats.impact.z}, ${stats.impact.speed} birim/sn)` : ''),
  );
  if (process.env.DEBUG === name) frames.forEach((fr, i) => i % 2 === 0 && console.log(`  t=${times[i].toFixed(2)} top [${fr.ball.toArray().map((v) => v.toFixed(0)).join(', ')}]  sap ucu [${fr.A.toArray().map((v) => v.toFixed(0)).join(', ')}]`));
  return { name, length, loop: loop ? 'loop' : 'once', tracks };
}

// ======================================================================
// ANİMASYONLAR
// ======================================================================
const TAU = Math.PI * 2;
const sin = Math.sin;
const cos = Math.cos;

/** idle: kambur, tetikte, ağır ağır salınır; elindeki topu küçük dairelerle sallar; ölü gibi ani seğirmeler. */
function idle(t) {
  const T = 4;
  const a = (TAU * t) / T; // 4 sn
  const b = 2 * a; // 2 sn
  // seğirmeler
  const tw1 = bump(t, 1.42, 0.06, 0.26, 0.22); // kafa bir yana kırılır
  const tw1j = bump(t, 1.42, 0.05, 0.03, 0.16); // aynı anda gövde irkilir
  const tw2 = shake(t, 3.12, 0.34, 7.5); // kafa hızlı titrer
  const tw2j = bump(t, 3.12, 0.05, 0.04, 0.2); // gürz kolu seğirir, top silkelenir
  return {
    hipsPos: [1.1 * sin(a), -1.0 + 0.55 * cos(b) - 0.5 * tw1j, 0.8 + 0.4 * cos(a)],
    hipsRot: [-2, 3.5 * sin(a), 1.8 * sin(a)],
    torso: [-6 + 2 * sin(b + 0.6) - 3 * tw1j, 3 + 5 * sin(a + 0.9) + 2.5 * tw1j, -2 - 2.4 * sin(a) - 2 * tw2j],
    head: [-5 + 2 * sin(b) + 3 * tw1, 6 * sin(a + 2.0) + 5 * tw1 + 9 * tw2, 8 - 19 * tw1 + 4 * tw2],
    headAdd: [0, 0, 0],
    armR: [10 + 4.2 * sin(b), -8 + 5.5 * cos(b), 6 + 1.5 * sin(a) + 3 * tw2j],
    foreR: [16 + 3.5 * sin(b + 1) + 9 * tw2j, 0, 0],
    wristR: [-8 + 5 * sin(b + 2), 0, 4 * cos(b)],
    armL: [10 + 3 * sin(a + 1) + 4 * tw1j, 6, -6 + 2 * sin(a)],
    foreL: [16 + 3 * sin(b) + 6 * tw1j, 0, 0],
    shield: [2 * sin(a), -35 + 6 * sin(a + 0.5), 2.5 * sin(a + 2)],
    footR: BASE.footR,
    footL: BASE.footL,
  };
}

/** walk: öne eğik, saldırgan sokulma; kalkan önde, gürz yerde sürüklenir; ağır basan adımda ölü gibi yalpalar. */
const WALK_T = 1.0;
const STRIDE = 11;
const STANCE = 0.58;
const WALK_SPEED = STRIDE / (STANCE * WALK_T); // birim/sn (zeminin canlıya göre hızı)
let WALK_TAU = 0;
function walk(t) {
  const ph = (t / WALK_T) % 1;
  const a = TAU * ph;
  const foot = (p, x, yaw) => {
    if (p < STANCE) {
      const u = p / STANCE;
      // topuk vurur → düz basar → topuk kalkar
      const pitch = u < 0.16 ? 14 * (1 - u / 0.16) : u > 0.68 ? -28 * EASE.io2((u - 0.68) / 0.32) : 0;
      return [x, 0, -STRIDE / 2 + STRIDE * u, yaw, pitch];
    }
    const u = (p - STANCE) / (1 - STANCE);
    const pitch = u < 0.35 ? -28 - 8 * (u / 0.35) : -36 + 50 * EASE.io2((u - 0.35) / 0.65);
    return [x, 3.2 * sin(Math.PI * u) ** 0.85, STRIDE / 2 - STRIDE * EASE.io2(u), yaw, pitch];
  };
  const heavy = Math.max(0, sin(a)) ** 2; // sağ ayak basarken çöker
  const jerk = bump(ph, 0.6, 0.05, 0.03, 0.12); // kafa seğirir
  return {
    hipsPos: [0.9 * sin(a), -1.7 - 0.8 * cos(2 * a) - 0.5 * heavy, 0.6],
    hipsRot: [-4, 6 * cos(a), 2.5 * sin(a)],
    torso: [-11 - 3 * heavy + 1.5 * sin(2 * a + 0.5), -11 * cos(a), -1 - 3.5 * sin(a - 0.4)],
    head: [-4 + 1.5 * sin(2 * a + 1), 3 * sin(a + 0.6), 7 + 3 * sin(a - 0.8) - 7 * jerk],
    headAdd: [0, 0, 0],
    armR: [-20 - 9 * cos(a), -16, 11 + 2 * sin(a)],
    foreR: [16 + 6 * cos(a + 0.5), 0, 0],
    wristR: [-62 + 6 * sin(a), 0, 0],
    armL: [30 + 4 * cos(a), 6, -10],
    foreL: [78 + 5 * sin(2 * a), WALK_TAU, 0],
    shield: [2 * sin(2 * a), -66, 3 * sin(a)],
    footR: foot(ph, 0.8, -5),
    footL: foot((ph + 0.5) % 1, -0.8, 6),
  };
}

/** Zaman izlerinden parametre fonksiyonu; verilmeyen parametre temel duruşta kalır. foreL'de 'auto' → bestTau. */
function fromTracks(name, tracks, post) {
  const fns = Object.fromEntries(Object.entries(tracks).map(([k, keys]) => [k, K(keys)]));
  const taus = [];
  for (const key of tracks.foreL ?? []) {
    if (key[1][1] !== 'auto') continue;
    const P = {};
    for (const k of Object.keys(BASE)) P[k] = k === 'foreL' ? [key[1][0], 0, 0] : fns[k] ? fns[k](key[0]) : BASE[k];
    key[1] = [key[1][0], bestTau(P), 0];
    taus.push(`${key[0]}s→${key[1][1]}°`);
  }
  if (taus.length) console.log(`  ${name}: kalkan kolu dönmesi ${taus.join(', ')}`);
  return (t) => {
    const P = {};
    for (const k of Object.keys(BASE)) P[k] = fns[k] ? fns[k](t) : BASE[k];
    return post ? post(P, t) : P;
  };
}
const fR = BASE.footR;
const fL = BASE.footL;

/**
 * attack_swing: kalkanıyla birlikte sağa kurulur (top sağ omzunun arkasına savrulur), sonra bütün gövdesiyle
 * sağdan sola çapraz savurur; top soldan başının üstünden dolanıp sağ yanına geri iner.
 */
const attackSwing = (() => {
  const NAME = 'attack_swing';
  const L = 1.7;
  const tr = {
    hipsPos: [[0, BASE.hipsPos], [0.34, [1.8, -2.4, 2.4], 'io2'], [0.46, [2.0, -2.6, 2.7], 'io2'], [0.7, [-1.2, -3.0, -4.0], 'in2'], [0.84, [-1.6, -2.4, -3.4], 'out'], [1.12, [-0.6, -1.4, -1.6], 'io'], [L, BASE.hipsPos, 'io']],
    hipsRot: [[0, BASE.hipsRot], [0.34, [3, -19, -3], 'io2'], [0.46, [4, -21, -3], 'io2'], [0.7, [-8, 21, 4], 'in2'], [0.84, [-6, 25, 3], 'out'], [1.12, [-2, 6, 0], 'io'], [L, BASE.hipsRot, 'io']],
    torso: [[0, BASE.torso], [0.34, [7, -38, -6], 'io2'], [0.46, [9, -42, -7], 'io2'], [0.7, [-15, 36, 8], 'in2'], [0.86, [-11, 41, 6], 'out'], [1.14, [-8, 18, 2], 'io'], [L, BASE.torso, 'io']],
    head: [[0, BASE.head], [0.34, [-8, 6, -10], 'io2'], [0.46, [-9, 4, -12], 'io2'], [0.7, [-10, 0, 12], 'in2'], [0.84, [-3, 10, 14], 'out'], [1.12, [-2, 2, 10], 'io'], [L, BASE.head, 'io']],
    armR: [[0, BASE.armR], [0.34, [60, -116, 0], 'io2'], [0.46, [63, -124, 0], 'io2'], [0.58, [68, -56, 0], 'in2'], [0.7, [64, 10, 0], 'lin'], [0.86, [58, 22, 0], 'out'], [1.14, [36, 4, 4], 'io'], [L, BASE.armR, 'io']],
    foreR: [[0, BASE.foreR], [0.34, [76, 0, 0], 'io2'], [0.46, [82, 0, 0], 'io2'], [0.6, [20, 0, 0], 'in2'], [0.7, [8, 0, 0], 'out'], [0.9, [32, 0, 0], 'io'], [L, BASE.foreR, 'io']],
    wristR: [[0, BASE.wristR], [0.34, [-30, 0, 0], 'io2'], [0.46, [-26, 0, 0], 'io2'], [0.6, [-58, 0, 0], 'in2'], [0.86, [-46, 0, 0], 'out'], [1.14, [-22, 0, 0], 'io'], [L, BASE.wristR, 'io']],
    armL: [[0, BASE.armL], [0.34, [48, -10, -4], 'io2'], [0.46, [50, -12, -4], 'io2'], [0.7, [22, 66, -30], 'in2'], [0.84, [18, 74, -34], 'out'], [1.12, [20, 24, -12], 'io'], [L, BASE.armL, 'io']],
    foreL: [[0, BASE.foreL], [0.34, [84, 'auto', 0], 'io2'], [0.46, [88, 'auto', 0], 'io2'], [0.7, [34, 'auto', 0], 'in2'], [1.12, [30, 'auto', 0], 'io'], [L, BASE.foreL, 'io']],
    shield: [[0, BASE.shield], [0.34, [-4, -82, 0], 'io2'], [0.46, [-5, -84, 0], 'io2'], [0.7, [6, 6, 4], 'in2'], [0.84, [4, 12, 4], 'out'], [1.12, [0, -20, 0], 'io'], [L, BASE.shield, 'io']],
    // sağ ayak: kurulurken geri-sağa basar, savururken öne atılır, sonra yerine döner
    footR: [[0, fR], [0.08, fR, 'lin'], [0.18, [2.2, 2.4, 3.2, -22, -12], 'out2'], [0.28, [3.0, 0, 5.5, -34, 0], 'in2'], [0.48, [3.0, 0, 5.5, -34, -18], 'io2'], [0.58, [2.4, 2.6, -0.5, -14, -8], 'out2'], [0.68, [1.5, 0, -6.5, 4, 0], 'in2'], [1.14, [1.5, 0, -6.5, 4, 0], 'lin'], [1.26, [1.2, 2.2, -3, -2, 6], 'out2'], [1.38, fR, 'in2']],
    // sol ayak yerinde döner
    footL: [[0, fL], [0.34, [-0.8, 0, -0.5, -8, 0], 'io'], [0.46, [-0.8, 0, -0.5, -8, 0], 'lin'], [0.7, [-0.8, 0, -0.5, 24, 0], 'in2'], [1.12, [-0.8, 0, -0.5, 16, 0], 'lin'], [L, fL, 'io']],
  };
  return fromTracks(NAME, tr, (P, t) => {
    // kurulmanın tepesinde gerilme titremesi, savuruş bitiminde sarsıntı
    const tremble = shake(t, 0.34, 0.12, 26) * 1.2;
    const jolt = shake(t, 0.7, 0.3, 11);
    P.torso = add(P.torso, [tremble, 0, 3 * jolt]);
    P.head = add(P.head, [4 * jolt, 0, 0]);
    return P;
  });
})();

/** shield_bash: kalkanın arkasına büzülür, sol omzuyla patlayarak öne atılır, sol ayağını yere vurur. */
const shieldBash = (() => {
  const NAME = 'shield_bash';
  const L = 1.1;
  const tr = {
    hipsPos: [[0, BASE.hipsPos], [0.24, [-1.2, -3.0, 3.0], 'out'], [0.33, [-1.3, -3.3, 3.3], 'io2'], [0.45, [0.8, -2.4, -7.5], 'in2'], [0.54, [0.6, -2.0, -6.0], 'out'], [0.72, [0.4, -1.8, -4.5], 'io'], [L, BASE.hipsPos, 'io']],
    hipsRot: [[0, BASE.hipsRot], [0.24, [-4, 22, 2], 'out'], [0.33, [-5, 25, 2], 'io2'], [0.45, [-10, -30, -3], 'in2'], [0.54, [-7, -26, -2], 'out'], [0.72, [-5, -16, -1], 'io'], [L, BASE.hipsRot, 'io']],
    torso: [[0, BASE.torso], [0.24, [-10, 20, 4], 'out'], [0.33, [-12, 23, 5], 'io2'], [0.45, [-15, -26, -4], 'in2'], [0.54, [-8, -22, -3], 'out'], [0.72, [-8, -12, -2], 'io'], [L, BASE.torso, 'io']],
    head: [[0, BASE.head], [0.24, [-13, -4, 4], 'out'], [0.33, [-14, -5, 3], 'io2'], [0.45, [-6, 0, -9], 'in2'], [0.54, [2, 2, -12], 'out'], [0.72, [-4, 0, 2], 'io'], [L, BASE.head, 'io']],
    armL: [[0, BASE.armL], [0.24, [34, -12, -4], 'out'], [0.33, [32, -14, -4], 'io2'], [0.45, [76, -4, -8], 'in2'], [0.54, [66, -4, -8], 'out'], [0.72, [48, 0, -6], 'io'], [L, BASE.armL, 'io']],
    foreL: [[0, BASE.foreL], [0.24, [100, 'auto', 0], 'out'], [0.33, [104, 'auto', 0], 'io2'], [0.45, [72, 'auto', 0], 'in2'], [0.54, [80, 'auto', 0], 'out'], [0.72, [70, 'auto', 0], 'io'], [L, BASE.foreL, 'io']],
    shield: [[0, BASE.shield], [0.24, [-6, -88, 0], 'out'], [0.33, [-8, -88, 0], 'io2'], [0.45, [9, -90, 0], 'in2'], [0.54, [2, -88, 0], 'out'], [0.72, [0, -70, 0], 'io'], [L, BASE.shield, 'io']],
    armR: [[0, BASE.armR], [0.24, [-22, -25, 16], 'out'], [0.33, [-26, -26, 18], 'io2'], [0.45, [-38, -30, 26], 'in2'], [0.6, [-10, -20, 16], 'out'], [L, BASE.armR, 'io']],
    foreR: [[0, BASE.foreR], [0.24, [30, 0, 0], 'out'], [0.45, [14, 0, 0], 'in2'], [0.6, [34, 0, 0], 'out'], [L, BASE.foreR, 'io']],
    // sol ayak öne vurur
    footL: [[0, fL], [0.33, [-0.8, 0, -0.5, 14, 0], 'io'], [0.39, [-1.2, 2.8, -4.5, 6, 16], 'out2'], [0.45, [-1.5, 0, -9, 0, 0], 'in2'], [0.76, [-1.5, 0, -9, 0, 0], 'lin'], [0.87, [-1.2, 2.2, -5, 4, -6], 'out2'], [0.98, fL, 'in2']],
    // sağ ayak geride kalır, topuğu kalkar
    footR: [[0, fR], [0.33, [0.8, 0, 0.5, -2, 0], 'io'], [0.45, [0.8, 0, 0.5, -22, -30], 'in2'], [0.76, [0.8, 0, 0.5, -20, -22], 'lin'], [L, fR, 'io']],
  };
  return fromTracks(NAME, tr, (P, t) => {
    const hit = shake(t, 0.45, 0.26, 13);
    P.hipsPos = add(P.hipsPos, [0, 0, 1.2 * hit]);
    P.torso = add(P.torso, [3 * hit, 0, 0]);
    P.shield = add(P.shield, [5 * hit, 0, 2 * hit]);
    P.head = add(P.head, [5 * hit, 0, 0]);
    return P;
  });
})();

/** smash: gürzü başının üstüne kaldırır, geri gerilir, bütün ağırlığıyla yere indirir; darbede sarsılır, kafasını kaldırıp bakar. */
const smash = (() => {
  const NAME = 'smash';
  const L = 1.7;
  const tr = {
    hipsPos: [[0, BASE.hipsPos], [0.2, [0.5, -2.4, 1.0], 'out'], [0.5, [0.3, 0.2, 2.4], 'io'], [0.58, [0.3, 0.4, 2.6], 'io2'], [0.74, [0, -5.2, -2.0], 'in2'], [1.05, [0, -4.6, -1.6], 'io'], [L, BASE.hipsPos, 'io']],
    hipsRot: [[0, BASE.hipsRot], [0.2, [-4, -6, 0], 'out'], [0.5, [6, -10, 0], 'io'], [0.58, [7, -11, 0], 'io2'], [0.74, [-12, 8, 0], 'in2'], [1.05, [-10, 6, 0], 'io'], [L, BASE.hipsRot, 'io']],
    torso: [[0, BASE.torso], [0.2, [-10, -8, -2], 'out'], [0.5, [16, -14, -3], 'io'], [0.58, [19, -15, -3], 'io2'], [0.74, [-44, 10, 2], 'in2'], [1.05, [-38, 8, 2], 'io'], [L, BASE.torso, 'io']],
    head: [[0, BASE.head], [0.2, [-10, 0, 6], 'out'], [0.5, [10, 0, 6], 'io'], [0.58, [12, 0, 5], 'io2'], [0.74, [-18, 0, -4], 'in2'], [0.9, [12, 0, -11], 'out'], [1.15, [8, 0, -9], 'io'], [L, BASE.head, 'io']],
    // kol: arkaya-yukarı kaldırır (gürz sırtına sarkar), sonra öne-aşağı 45° indirir; bilek sapı kolun devamı yapar
    armR: [[0, BASE.armR], [0.2, [58, -22, 10], 'io2'], [0.5, [194, -8, 12], 'io'], [0.58, [200, -8, 12], 'io2'], [0.66, [152, -4, 8], 'in2'], [0.74, [90, 4, 4], 'lin'], [1.05, [88, 4, 4], 'io'], [1.32, [50, -14, 8], 'io'], [L, BASE.armR, 'io']],
    foreR: [[0, BASE.foreR], [0.2, [62, 0, 0], 'io2'], [0.5, [55, 0, 0], 'io'], [0.58, [60, 0, 0], 'io2'], [0.66, [30, 0, 0], 'in2'], [0.74, [6, 0, 0], 'lin'], [1.05, [10, 0, 0], 'io'], [1.32, [52, 0, 0], 'io'], [L, BASE.foreR, 'io']],
    wristR: [[0, BASE.wristR], [0.5, [34, 0, 0], 'io'], [0.58, [38, 0, 0], 'io2'], [0.66, [-20, 0, 0], 'in2'], [0.74, [-80, 0, 0], 'lin'], [1.05, [-72, 0, 0], 'io'], [1.32, [-40, 0, 0], 'io'], [L, BASE.wristR, 'io']],
    armL: [[0, BASE.armL], [0.2, [30, 0, -8], 'out'], [0.5, [55, 20, -12], 'io'], [0.58, [58, 22, -12], 'io2'], [0.74, [28, 42, -22], 'in2'], [1.05, [28, 38, -20], 'io'], [L, BASE.armL, 'io']],
    foreL: [[0, BASE.foreL], [0.5, [40, 'auto', 0], 'io'], [0.74, [52, 'auto', 0], 'in2'], [1.05, [50, 'auto', 0], 'io'], [L, BASE.foreL, 'io']],
    shield: [[0, BASE.shield], [0.5, [-10, -60, 0], 'io'], [0.58, [-12, -62, 0], 'io2'], [0.74, [10, -28, 0], 'in2'], [1.05, [8, -30, 0], 'io'], [L, BASE.shield, 'io']],
    footL: [[0, fL], [0.2, fL, 'lin'], [0.3, [-1.0, 2.6, -3, 7, 14], 'out2'], [0.4, [-1.2, 0, -5.5, 6, 0], 'in2'], [1.2, [-1.2, 0, -5.5, 6, 0], 'lin'], [1.34, [-1.0, 2.2, -3, 7, -6], 'out2'], [1.48, fL, 'in2']],
    footR: [[0, fR], [0.5, [1.2, 0, 1.5, -10, 0], 'io'], [0.74, [1.2, 0, 1.5, -10, -24], 'in2'], [1.15, [1.2, 0, 1.5, -10, -18], 'io'], [L, fR, 'io']],
  };
  return fromTracks(NAME, tr, (P, t) => {
    const top = shake(t, 0.5, 0.1, 30) * 0.8; // tepede gerilme titremesi
    const hit = shake(t, 0.76, 0.4, 12); // yere vurunca sarsıntı
    P.torso = add(P.torso, [top + 4 * hit, 0, 2 * hit]);
    P.hipsPos = add(P.hipsPos, [0, -0.8 * Math.abs(hit), 0]);
    P.armR = add(P.armR, [5 * hit, 0, 0]);
    P.armL = add(P.armL, [3 * hit, 0, 0]);
    P.head = add(P.head, [0, 6 * hit, 0]);
    return P;
  });
})();

// vuruş animasyonlarının sonunda top sakinleşsin diye sönüm artar
const settle = (from, to) => (t) => (t < from ? 0.55 : 0.55 + 6 * EASE.io2(clamp((t - from) / (to - from), 0, 1)));

WALK_TAU = bestTau(walk(0));
console.log(`  walk: kalkan kolu dönmesi ${WALK_TAU}°`);

const animations = [
  bake({ name: 'idle', length: 4, loop: true, fn: idle, damping: () => 0.9 }),
  bake({ name: 'walk', length: WALK_T, loop: true, fn: walk, damping: () => 0.9, cycles: 8, ground: [0, WALK_SPEED], kicks: [[0.2, [0, 28, -4]], [0.7, [0, 18, 0]]] }),
  bake({ name: 'attack_swing', length: 1.7, loop: false, fn: attackSwing, damping: K([[0, 1.0], [0.44, 1.0, 'lin'], [0.47, 0.3, 'lin'], [0.66, 0.3, 'lin'], [0.7, 4, 'lin'], [1.7, 4, 'lin']]), hits: [[0.655, 0.12]], blendOut: 0.45 }),
  bake({ name: 'shield_bash', length: 1.1, loop: false, fn: shieldBash, damping: settle(0.7, 1.1) }),
  bake({ name: 'smash', length: 1.7, loop: false, fn: smash, damping: K([[0, 1.2], [0.56, 1.2, 'lin'], [0.6, 0.3, 'lin'], [0.8, 0.3, 'lin'], [1.0, 3, 'lin'], [1.7, 4, 'lin']]), blendOut: 0.4 }),
];

project.animations = animations;
// önce geçici dosyaya yaz, sonra adını değiştir: yarıda kesilirse proje dosyası bozulmaz
writeFileSync(`${file}.tmp`, JSON.stringify(project, null, 1));
renameSync(`${file}.tmp`, file);
console.log(`yazıldı: ${file} | yürüme hızı ${r2(WALK_SPEED)} birim/sn (${r2(WALK_SPEED / 16)} blok/sn)`);
