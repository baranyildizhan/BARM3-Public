import {
  emptyPixels,
  FACES,
  faceFromNormal,
  facePixelPoint,
  faceTexelSize,
  FACE_NORMALS,
  pointToFacePixel,
  type Cube,
  type FaceName,
  type FacePixels,
  type Vec3,
} from '@barm3/shared';

/** detail: elle çizim (cube.paint), material: desen üreteçleri (cube.material). Detay malzemenin üstüne çizilir. */
export type Layer = 'detail' | 'material';
export const LAYERS: Layer[] = ['material', 'detail'];
const KEY = { detail: 'paint', material: 'material' } as const;

export type FaceLayer = Partial<Record<FaceName, FacePixels>>;

export function getLayer(cube: Cube, layer: Layer): FaceLayer | undefined {
  return cube[KEY[layer]];
}

function setLayer(cube: Cube, layer: Layer, value: FaceLayer | undefined) {
  if (value) cube[KEY[layer]] = value;
  else delete cube[KEY[layer]];
}

/** Yüzün piksel dizisini (yoksa boş olarak oluşturup) döndürür. */
export function layerPixels(cube: Cube, layer: Layer, face: FaceName): FacePixels {
  const [cols, rows] = faceTexelSize(cube, face);
  const l = getLayer(cube, layer) ?? {};
  setLayer(cube, layer, l);
  return (l[face] ??= emptyPixels(cols, rows));
}

export function hasPaint(cube: Cube): boolean {
  return !!(cube.paint || cube.material);
}

export function paintErrors(cube: Cube): string[] {
  const errors: string[] = [];
  for (const layer of LAYERS)
    for (const [face, px] of Object.entries(getLayer(cube, layer) ?? {}) as [FaceName, FacePixels][]) {
      const [cols, rows] = faceTexelSize(cube, face);
      if (px.length !== rows || px.some((row) => row.length !== cols))
        errors.push(`${cube.id}: ${face} yüzünün ${layer} katmanı ${cols}x${rows} boyutunda olmalı.`);
    }
  return errors;
}

/** Boş (tamamen null) yüzleri ve boş katmanları temizler. */
export function tidyPaint(cube: Cube) {
  for (const layer of LAYERS) {
    const l = getLayer(cube, layer);
    if (!l) continue;
    for (const face of FACES) {
      const px = l[face];
      if (px && px.every((row) => row.every((v) => v === null))) delete l[face];
    }
    if (!Object.keys(l).length) setLayer(cube, layer, undefined);
  }
}

/** Boyutu değişen küpün katmanlarını siler (piksel ızgarası artık uymaz). */
export function dropPaint(cube: Cube): boolean {
  const had = hasPaint(cube);
  setLayer(cube, 'detail', undefined);
  setLayer(cube, 'material', undefined);
  return had;
}

/**
 * Geometrik dönüşüm (ayna, 90° döndürme) sonrası boyayı yeni küpe taşır.
 * mapPoint/mapNormal eski küpün yerel uzayından yenisine dönüştürür.
 */
export function remapPaint(before: Cube, after: Cube, mapPoint: (p: Vec3) => Vec3, mapNormal: (n: Vec3) => Vec3) {
  for (const layer of LAYERS) {
    const src = getLayer(before, layer);
    if (!src) continue;
    const out: FaceLayer = {};
    for (const [face, px] of Object.entries(src) as [FaceName, FacePixels][]) {
      const nf = faceFromNormal(mapNormal(FACE_NORMALS[face]));
      if (!nf) continue;
      const [cols, rows] = faceTexelSize(after, nf);
      const dst = (out[nf] ??= emptyPixels(cols, rows));
      px.forEach((row, r) =>
        row.forEach((color, c) => {
          if (!color) return;
          const hit = pointToFacePixel(after, nf, mapPoint(facePixelPoint(before, face, c, r)));
          if (hit) dst[hit[1]][hit[0]] = color;
        }),
      );
    }
    setLayer(after, layer, out);
  }
  tidyPaint(after);
}

/** Kesilmiş bir parçanın, eski küple aynı düzlemde kalan yüzlerine boyayı aktarır. */
export function inheritPaint(source: Cube, piece: Cube) {
  for (const layer of LAYERS) {
    setLayer(piece, layer, undefined);
    const src = getLayer(source, layer);
    if (!src) continue;
    const out: FaceLayer = {};
    for (const [face, px] of Object.entries(src) as [FaceName, FacePixels][]) {
      const [cols, rows] = faceTexelSize(piece, face);
      if (!cols || !rows) continue;
      const dst = emptyPixels(cols, rows);
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++) {
          const hit = pointToFacePixel(source, face, facePixelPoint(piece, face, c, r));
          if (hit) dst[r][c] = px[hit[1]]?.[hit[0]] ?? null;
        }
      out[face] = dst;
    }
    setLayer(piece, layer, out);
  }
  tidyPaint(piece);
}

/** Satırları yüz piksellerine yazar. Taşma varsa hata metni döndürür (clip=false). */
export function applyRows(
  cube: Cube,
  face: FaceName,
  rows: string[],
  legend: Record<string, string | null>,
  offset: [number, number],
  clip: boolean,
  layer: Layer = 'detail',
): string | null {
  const [cols, nrows] = faceTexelSize(cube, face);
  if (!cols || !nrows) return `${cube.id}.${face}: yüzün alanı yok.`;
  const width = Math.max(...rows.map((r) => [...r].length));
  if (!clip && (offset[0] + width > cols || offset[1] + rows.length > nrows || offset[0] < 0 || offset[1] < 0))
    return `${cube.id}.${face} yüzü ${cols}x${nrows} piksel; desen ${width}x${rows.length} (ofset ${offset.join(',')}) sığmıyor. clip=true ile kırpabilirsin.`;
  const px = layerPixels(cube, layer, face);
  rows.forEach((row, r) =>
    [...row].forEach((ch, c) => {
      if (!(ch in legend)) return;
      const x = offset[0] + c;
      const y = offset[1] + r;
      if (x < 0 || y < 0 || x >= cols || y >= nrows) return;
      px[y][x] = legend[ch];
    }),
  );
  tidyPaint(cube);
  return null;
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Yüze rastgele (tohumlu, tekrarlanabilir) renk pikselleri serpiştirir. */
export function applyNoise(
  cube: Cube,
  face: FaceName,
  colors: string[],
  density: number,
  seed: number,
  onlyUnpainted: boolean,
  layer: Layer = 'material',
): number {
  const [cols, rows] = faceTexelSize(cube, face);
  if (!cols || !rows) return 0;
  const rand = mulberry32(hashString(`${seed}:${cube.id}:${face}`));
  const px = layerPixels(cube, layer, face);
  let n = 0;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const roll = rand();
      const pick = colors[Math.floor(rand() * colors.length)];
      if (roll >= density) continue;
      if (onlyUnpainted && px[r][c] !== null) continue;
      px[r][c] = pick;
      n++;
    }
  tidyPaint(cube);
  return n;
}
