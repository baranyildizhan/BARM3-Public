import { Vector3 } from 'three';
import { cubeMatrix, facePixelPoint, faceTexelSize, FACE_CORNERS, FACE_NORMALS, type Cube, type FaceName, type Project, type Vec3 } from '@barm3/shared';

// ---------- tohumlu gürültü ----------

function hash3(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2147483647) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** 0..1 arası pürüzsüz 3B değer gürültüsü */
export function valueNoise(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const u = smooth(x - xi);
  const v = smooth(y - yi);
  const w = smooth(z - zi);
  const c = (dx: number, dy: number, dz: number) => hash3(xi + dx, yi + dy, zi + dz, seed);
  return lerp(
    lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v),
    lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v),
    w,
  );
}

export interface Worley {
  f1: number;
  f2: number;
  id1: number;
  id2: number;
  center: Vec3;
}

/** 3B Worley (Voronoi) gürültüsü: en yakın iki öznitelik noktasına uzaklık. Hücre boyu `size`. */
export function worley(p: Vec3, size: number, seed: number): Worley {
  const g = p.map((v) => v / size) as Vec3;
  const gi = g.map(Math.floor);
  let f1 = Infinity;
  let f2 = Infinity;
  let id1 = 0;
  let id2 = 0;
  let center: Vec3 = [0, 0, 0];
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++)
      for (let dz = -1; dz <= 1; dz++) {
        const cx = gi[0] + dx;
        const cy = gi[1] + dy;
        const cz = gi[2] + dz;
        const fp: Vec3 = [
          (cx + 0.15 + 0.7 * hash3(cx, cy, cz, seed)) * size,
          (cy + 0.15 + 0.7 * hash3(cx, cy, cz, seed + 1)) * size,
          (cz + 0.15 + 0.7 * hash3(cx, cy, cz, seed + 2)) * size,
        ];
        const d = Math.hypot(p[0] - fp[0], p[1] - fp[1], p[2] - fp[2]);
        const id = Math.floor(hash3(cx, cy, cz, seed + 3) * 0x7fffffff);
        if (d < f1) {
          f2 = f1;
          id2 = id1;
          f1 = d;
          id1 = id;
          center = fp;
        } else if (d < f2) {
          f2 = d;
          id2 = id;
        }
      }
  return { f1, f2, id1, id2, center };
}

// ---------- yüz pikselleri ↔ model uzayı ----------

export interface SurfaceSample {
  /** Yüzeydeki nokta (model uzayı, dinlenme pozu) */
  surface: Vec3;
  /** Yüzeyin yarım birim içi: en dış voxel katmanının merkezi. Köşelerde iki yüz aynı noktayı örnekler. */
  inner: Vec3;
  normal: Vec3;
  /** Yüzde +sütun (sağ) ve +satır (aşağı) yönleri, model uzayında birim vektör */
  right: Vec3;
  down: Vec3;
  /** Pikselin yüzdeki yeri ve yüzün boyutu */
  col: number;
  row: number;
  cols: number;
  rows: number;
  /**
   * Yüzey üzerinde dc sütun, dr satır ötedeki voxelin merkezi (model uzayı). Yüzün kenarını aşan adım
   * küpün dışına çıkmaz, köşeden dönüp komşu yüzün dış katmanında devam eder: kenarda hayalet taş
   * (dolayısıyla iki yüzde birden çift derz) oluşmaz.
   */
  step(dc: number, dr: number): Vec3;
}

export function surfaceSampler(project: Project) {
  const cache = new Map<string, ReturnType<typeof cubeMatrix>>();
  return (cube: Cube, face: FaceName, c: number, r: number): SurfaceSample => {
    let m = cache.get(cube.id);
    if (!m) {
      m = cubeMatrix(project, cube);
      cache.set(cube.id, m);
    }
    const mat = m;
    const local = facePixelPoint(cube, face, c, r);
    const n = FACE_NORMALS[face];
    const innerLocal: Vec3 = [local[0] - n[0] * 0.5, local[1] - n[1] * 0.5, local[2] - n[2] * 0.5];
    const surface = new Vector3(...local).applyMatrix4(mat);
    const inner = new Vector3(...innerLocal).applyMatrix4(mat);
    const normal = new Vector3(...n).transformDirection(mat);
    const { tl, tr, bl } = FACE_CORNERS[face];
    const rl = new Vector3(tr[0] - tl[0], tr[1] - tl[1], tr[2] - tl[2]).normalize();
    const dl = new Vector3(bl[0] - tl[0], bl[1] - tl[1], bl[2] - tl[2]).normalize();
    const right = rl.clone().transformDirection(mat);
    const down = dl.clone().transformDirection(mat);
    // dış voxel katmanının merkezlerinin aralığı (yarım birim içeride); ince küpte orta
    const lo = cube.from.map((f, i) => Math.min(f + 0.5, (f + cube.to[i]) / 2));
    const hi = cube.to.map((t, i) => Math.max(t - 0.5, (cube.from[i] + t) / 2));
    const [cols, rows] = faceTexelSize(cube, face);
    const step = (dc: number, dr: number): Vec3 => {
      const q = [innerLocal[0] + rl.x * dc + dl.x * dr, innerLocal[1] + rl.y * dc + dl.y * dr, innerLocal[2] + rl.z * dc + dl.z * dr];
      let excess = 0;
      for (let i = 0; i < 3; i++) {
        if (n[i]) continue;
        if (q[i] < lo[i]) (excess += lo[i] - q[i]), (q[i] = lo[i]);
        else if (q[i] > hi[i]) (excess += q[i] - hi[i]), (q[i] = hi[i]);
      }
      for (let i = 0; i < 3; i++) if (n[i]) q[i] = Math.max(lo[i], Math.min(hi[i], q[i] - n[i] * excess));
      return new Vector3(q[0], q[1], q[2]).applyMatrix4(mat).toArray() as Vec3;
    };
    return {
      surface: surface.toArray() as Vec3,
      inner: inner.toArray() as Vec3,
      normal: normal.toArray() as Vec3,
      right: right.toArray() as Vec3,
      down: down.toArray() as Vec3,
      col: c,
      row: r,
      cols,
      rows,
      step,
    };
  };
}

/** Bir küp yüzünün her pikseli için fn çağırır; fn renk adı ya da null (dokunma) döndürür. */
export function forEachFacePixel(cube: Cube, face: FaceName, fn: (c: number, r: number) => string | null | undefined, out: (string | null)[][]) {
  const [cols, rows] = faceTexelSize(cube, face);
  let n = 0;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const v = fn(c, r);
      if (v === undefined) continue;
      out[r][c] = v;
      n++;
    }
  return n;
}

// ---------- malzemeler ----------

export type PatternKind = 'cobble' | 'bricks' | 'planks' | 'speckle';

export interface GlowOptions {
  ramp: string[];
  /** Derzlerin ne kadarı kızgın (0..1) */
  amount: number;
  /** Kızgın çatlak yarı genişliği (birim) */
  width: number;
  minY?: number;
  maxY?: number;
  /** Yukarı bakan yüzlerde daha çok (0..1) */
  upBias: number;
  /** Bu 3B yolların yakınındaki derzler kızgın olur (width = koridorun yarı genişliği); çatlak hep derzin üstünden gider. */
  paths?: Vec3[][];
}

export interface PatternOptions {
  pattern: PatternKind;
  /** koyudan açığa: [0] dış çizgi/derz, [1] gölge, ortası taban tonları, [son] ışık */
  ramp: string[];
  scale: number;
  seed: number;
  variation: number;
  outline: boolean;
  bevel: boolean;
  density: number;
  glow?: GlowOptions;
  /** cobble: taşların bir kısmı aynı uzunlukta başka rampayla (sıcak/soğuk taş). Derzler hep ana rampadan. */
  variants?: { ramp: string[]; share: number }[];
}

const LIGHT = new Vector3(0.25, 0.9, -0.35).normalize();

function rampRoles(ramp: string[]) {
  const n = ramp.length;
  // taban tonları rampanın ortasındaki iki ton: komşu taşlar arasında sert ton sıçraması olmasın
  const mid = Math.floor((n - 1) / 2);
  const base = n <= 3 ? [1] : n === 4 ? [1, 2] : [mid, mid + 1];
  return { outline: ramp[0], shadow: ramp[Math.min(1, n - 1)], highlight: ramp[n - 1], base };
}

function smoothstep(a: number, b: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function glowMask(g: GlowOptions, p: Vec3, n: Vec3): number {
  let m = 1;
  if (g.minY !== undefined) m *= smoothstep(g.minY - 2, g.minY + 2, p[1]);
  if (g.maxY !== undefined) m *= 1 - smoothstep(g.maxY - 2, g.maxY + 2, p[1]);
  m *= 1 - g.upBias + g.upBias * Math.max(0, Math.min(1, n[1] * 0.5 + 0.5));
  return m;
}

/** Taban tonu: hücre başına seçilir, düşük frekanslı gürültüyle kümeler halinde bir adım açılır/koyulaşır. */
function baseTone(ramp: string[], base: number[], cellHash: number, p: Vec3, opts: PatternOptions): string {
  let idx = base[Math.floor(cellHash * base.length) % base.length];
  const v = valueNoise(p[0] / 2.2, p[1] / 2.2, p[2] / 2.2, opts.seed + 11);
  if (v > 1 - 0.3 * opts.variation) idx = Math.min(idx + 1, ramp.length - 2);
  else if (v < 0.3 * opts.variation) idx = Math.max(idx - 1, 1);
  return ramp[idx];
}

/** Işık yönü: yukarıdan, hafif önden (-Z) ve canlının solundan (+X). */
const SUN = new Vector3(0.3, 1, -0.45).normalize();

/** Gürültüyle hafifçe kaydırılmış nokta: Voronoi sınırları düz çizgi yerine doğal eğriler olur. */
function warp(p: Vec3, seed: number, amp: number, freq: number): Vec3 {
  const q = (o: number) => (valueNoise(p[0] / freq + o, p[1] / freq - o, p[2] / freq + o * 0.5, seed + 20) - 0.5) * 2 * amp;
  return [p[0] + q(0), p[1] + q(17.3), p[2] + q(41.7)];
}

const warpStone = (p: Vec3, opts: PatternOptions) => warp(p, opts.seed, opts.scale * 0.4, opts.scale * 1.7);

/** Bir noktanın ait olduğu taş (bükülmüş Voronoi hücresi); center bükülmüş uzayda. */
function stoneCell(p: Vec3, opts: PatternOptions): Worley {
  return worley(warpStone(p, opts), opts.scale, opts.seed);
}

function stoneAt(p: Vec3, opts: PatternOptions): number {
  return stoneCell(p, opts).id1;
}

const warpedPaths = new WeakMap<Vec3[][], Vec3[][]>();

/**
 * Derz pikseli bir çatlak yolunun iki yakasını ayırıyor mu? Yolun yakınındaki her taş, merkezinin yola göre
 * hangi yanda kaldığına göre sol/sağ yakaya düşer; yalnız iki yakayı ayıran derzler kızar. Böylece çatlak
 * derzlerin üstünden tek, kesintisiz bir çizgi olarak gider (taşın çevresini halka gibi sarmaz, boşluk bırakmaz).
 * Dönüş: 0 (değil) .. 1 (yolun dibinde).
 */
function pathCrack(opts: PatternOptions, s: SurfaceSample, own: Vec3, other: Vec3): number {
  const g = opts.glow!;
  let wp = warpedPaths.get(g.paths!);
  if (!wp) {
    wp = g.paths!.map((path) => path.map((q) => warpStone(q, opts)));
    warpedPaths.set(g.paths!, wp);
  }
  const n = new Vector3(...s.normal);
  let best = 0;
  g.paths!.forEach((path, k) => {
    let d = Infinity;
    let seg = -1;
    for (let i = 0; i < path.length - 1; i++) {
      const di = distToSegment(s.surface, path[i], path[i + 1]);
      if (di < d) (d = di), (seg = i);
    }
    if (d >= g.width) return;
    const a = new Vector3(...wp![k][seg]);
    const b = new Vector3(...wp![k][seg + 1]);
    const side = n.clone().cross(b.clone().sub(a));
    const sideOf = (c: Vec3) => Math.sign(new Vector3(...c).sub(a).dot(side));
    if (sideOf(own) === sideOf(other)) return;
    best = Math.max(best, d < g.width * 0.6 ? 1 : (1 - d / g.width) / 0.4);
  });
  return best;
}

/**
 * Parke taşı — ayrık pixel-art kuralları (sürekli eşikler yerine komşu piksellere bakar):
 * 1. Her piksel 3B bükülmüş Voronoi'den bir taşa atanır (yüzler/küpler arası sürekli). Komşuya adım
 *    küpün kenarında köşeden döner (SurfaceSample.step), böylece kenarda çift derz olmaz.
 * 2. İki taş arasındaki sınıra tam 1 piksel derz (ışıktan uzak taraftaki komşu farklıysa). Derz tek renk
 *    değil: üç taşın birleştiği köşeler ve kümeler halinde bazı bölümler en koyu, gerisi bir ton açık.
 * 3. Her taş aynı kuralla gölgelenir (ışık yukarıdan): üst kenar sırası açık, büyük taşın ışık köşesi en açık,
 *    alt iç kenar bir ton koyu; içi taban tonunda, kümeli küçük açık/koyu lekelerle. Açık kenar yalnız yüzde
 *    en az üç sıra devam eden taşa verilir (kenara taşan ince şeritte tek açık nokta olmasın), aşağı bakan
 *    yüzde hiç verilmez.
 * 4. Kızgın çatlak yalnız derz pikselidir: rastgele derz çiftleri (amount) ve verilen yolların yakınındaki derzler.
 */
function cobble(opts: PatternOptions, s: SurfaceSample): string {
  const { ramp } = opts;
  const m = ramp.length;
  const roles = rampRoles(ramp);
  const R = new Vector3(...s.right);
  const D = new Vector3(...s.down);
  // ışığın yüz üzerindeki yönü: ly > 0 yukarıdan (satır azalan yön), lx > 0 sağdan
  const lx = SUN.dot(R);
  const ly = -SUN.dot(D);
  const at = (dc: number, dr: number) => stoneAt(dc || dr ? s.step(dc, dr) : s.inner, opts);
  const id = at(0, 0);
  // ışıktan uzak komşular (derzi bu taraf taşır) ve ışığa bakan komşular
  const farV = ly >= 0 ? 1 : -1; // aşağı
  const farH = lx >= 0 ? -1 : 1; // ışığın karşı yanı
  const idFarV = at(0, farV);
  const idFarH = at(farH, 0);
  const pix = hash3(Math.floor(s.inner[0] * 2), Math.floor(s.inner[1] * 2), Math.floor(s.inner[2] * 2), opts.seed + 13);
  const noise = (scale: number, salt: number) => valueNoise(s.inner[0] / scale, s.inner[1] / scale, s.inner[2] / scale, opts.seed + salt);

  // 1) derz
  const seamWith = idFarV !== id ? idFarV : idFarH !== id ? idFarH : null;
  if (seamWith !== null) {
    const g = opts.glow;
    if (g) {
      const pair = hash3(Math.min(id, seamWith), Math.max(id, seamWith), 7, opts.seed + 5);
      const threshold = g.amount * glowMask(g, s.surface, s.normal);
      let strength = pair < threshold ? 1 - pair / threshold : 0;
      if (g.paths?.length) {
        const otherAt = idFarV !== id ? s.step(0, farV) : s.step(farH, 0);
        strength = Math.max(strength, pathCrack(opts, s, stoneCell(s.inner, opts).center, stoneCell(otherAt, opts).center));
      }
      if (strength > 0) {
        const gm = g.ramp.length;
        if (strength < 0.25) return g.ramp[Math.min(1, gm - 1)];
        return g.ramp[pix < 0.25 ? gm - 1 : Math.max(gm - 2, 0)];
      }
    }
    if (opts.outline) {
      if (m < 5) return roles.outline;
      // köşe (iki yönde de farklı taş) ve kümeli bölümler en koyu; gerisi bir ton açık
      const junction = idFarV !== id && idFarH !== id;
      return junction || noise(2.2, 41) < 0.36 ? ramp[0] : ramp[1];
    }
  }

  // 2) taşın kendi gölgelemesi (taşın rampası: ana rampa ya da sıcak/soğuk varyant)
  let sr = ramp;
  if (opts.variants?.length) {
    let roll = hash3(id, 3, 9, opts.seed + 17);
    for (const v of opts.variants) {
      if (roll < v.share) {
        sr = v.ramp;
        break;
      }
      roll -= v.share;
    }
  }
  const t0 = roles.base[Math.floor(hash3(id, 1, 2, opts.seed) * roles.base.length) % roles.base.length];
  const up = (k: number) => sr[Math.min(t0 + k, m - 1)];
  // iç gölge, derzle birleşip kalın koyu çizgi olmasın: uzun rampalarda en koyu iki tona inmez
  const floor = m >= 6 ? 2 : 1;
  const down = (k: number) => sr[Math.max(t0 - k, floor)];
  const inFace = (dr: number) => s.row + dr >= 0 && s.row + dr < s.rows;
  if (opts.bevel) {
    // Kenar gölgesi yalnız dikey eksende (ışık yukarıdan): yan sınırlar düz 1 px derz kalır.
    const nearV = at(0, -farV) !== id;
    const lit = s.normal[1] > -0.5 && inFace(farV * 2) && at(0, farV) === id && at(0, farV * 2) === id;
    if (nearV && lit) {
      const nearH = at(-farH, 0) !== id;
      // en açık ton yalnız yeterince büyük taşın ışık köşesine
      if (nearH && at(farH * 2, 0) === id && at(farH, farV) === id) return up(2);
      return up(1);
    }
    // ışıktan uzak iç kenar (alt derzin hemen üstü): bir ton koyu
    if (!nearV && at(0, farV * 2) !== id) return down(1);
  }
  // 3) taşın içi: büyük taş tek renk kalmasın.
  //  a) yüzey: taşın içinde ikinci taban tonunda düzensiz bir bölge (yontulmuş yüz gibi)
  //  b) hacim: uzun taşta üst kısım bir ton açık, alt kısım bir ton koyu (kümeli, yuvarlak görünsün)
  //  c) kümeli küçük açık/koyu lekeler. Açık ton en açık tona (ışık kenarı) çıkmaz.
  const lighter = sr[Math.min(t0 + 1, m - 2)];
  const v = noise(1.6, 29);
  const spot = 0.08 + 0.14 * opts.variation;
  if (v < spot) return down(1);
  if (v > 1 - spot * 0.6) return lighter;
  let t = t0;
  if (roles.base.length > 1 && noise(2.4, 53) > 0.6 - 0.15 * opts.variation) t = roles.base.find((b) => b !== t0) ?? t0;
  if (opts.bevel) {
    // taşın bu sütundaki yüksekliği: ışık kenarına ve alt derze kaç sıra var (en çok 6)
    const reach = (dir: number) => {
      let k = 1;
      while (k <= 6 && at(0, dir * k) === id) k++;
      return k - 1;
    };
    const dn = reach(-farV);
    const df = reach(farV);
    const h = dn + df + 1;
    if (h >= 6) {
      const g = noise(1.9, 61);
      if (dn <= h * 0.34 && g > 0.42) return sr[Math.min(t + 1, m - 2)];
      if (df <= h * 0.3 && g < 0.58) return sr[Math.max(t - 1, floor)];
    }
  }
  return sr[t];
}

/** Model uzayındaki bir yüzey örneği için malzeme rengi. */
export function sampleMaterial(opts: PatternOptions, s: SurfaceSample): string {
  const { ramp } = opts;
  const roles = rampRoles(ramp);
  const p = s.inner;

  if (opts.pattern === 'cobble') return cobble(opts, s);

  if (opts.pattern === 'bricks') {
    const H = opts.scale;
    const L = opts.scale * 2;
    const row = Math.floor(p[1] / H);
    const off = (((row % 2) + 2) % 2) * (L / 2);
    const fy = p[1] / H - row;
    const fx = (p[0] + off) / L - Math.floor((p[0] + off) / L);
    const fz = (p[2] + off) / L - Math.floor((p[2] + off) / L);
    const bx = Math.floor((p[0] + off) / L);
    const bz = Math.floor((p[2] + off) / L);
    const mortar = fy * H < 1 || fx * L < 1 || fz * L < 1;
    if (opts.outline && mortar) return roles.outline;
    if (opts.bevel && (1 - fy) * H < 1) return roles.highlight;
    if (opts.bevel && fy * H < 2) return roles.shadow;
    return baseTone(ramp, roles.base, hash3(bx, row, bz, opts.seed), p, opts);
  }

  if (opts.pattern === 'planks') {
    const W = opts.scale;
    const board = Math.floor(p[1] / W);
    const fy = p[1] / W - board;
    if (opts.outline && fy * W < 1) return roles.outline;
    const along = p[0] + p[2];
    const grain = valueNoise(along / 6, p[1] * 1.3, board, opts.seed + 3);
    const knot = valueNoise(along / 2, p[1] / 2, board + 0.5, opts.seed + 4) > 0.9;
    if (knot) return roles.shadow;
    const idx = roles.base[Math.floor(hash3(board, 0, 0, opts.seed) * roles.base.length) % roles.base.length];
    if (grain > 0.68) return ramp[Math.min(idx + 1, ramp.length - 1)];
    if (grain < 0.3) return ramp[Math.max(idx - 1, 0)];
    return ramp[idx];
  }

  // speckle: taban gürültü + küçük benekler (cevher, liken, toz)
  const v = valueNoise(p[0] / opts.scale, p[1] / opts.scale, p[2] / opts.scale, opts.seed);
  if (v > 1 - opts.density * 0.5) return roles.highlight;
  if (v > 1 - opts.density * 0.5 - 0.06 && opts.outline) return roles.outline;
  return baseTone(ramp, roles.base, hash3(Math.floor(p[0] / 3), Math.floor(p[1] / 3), Math.floor(p[2] / 3), opts.seed), p, opts);
}

// ---------- 3B fırça ----------

function distToSegment(p: Vec3, a: Vec3, b: Vec3): number {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const len2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
  const t = len2 ? Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / len2)) : 0;
  return Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t);
}

export interface StrokeOptions {
  path: Vec3[];
  width: number;
  ramp: string[];
  jitter: number;
  seed: number;
}

/** Yüzey noktası çizgiye yakınsa rampadan renk (merkez = en açık/sıcak), değilse undefined. */
export function sampleStroke(opts: StrokeOptions, s: SurfaceSample): string | undefined {
  let d = Infinity;
  for (let i = 0; i < opts.path.length - 1; i++) d = Math.min(d, distToSegment(s.surface, opts.path[i], opts.path[i + 1]));
  if (opts.jitter) d += (valueNoise(s.surface[0] / 1.5, s.surface[1] / 1.5, s.surface[2] / 1.5, opts.seed) - 0.5) * opts.jitter * opts.width * 1.4;
  if (d >= opts.width) return undefined;
  const t = Math.max(0, d / opts.width);
  return opts.ramp[Math.round((1 - t) * (opts.ramp.length - 1))];
}
