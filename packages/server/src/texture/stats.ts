import type { RGB } from './compose.js';

const lum = (c: RGB) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
/** Kırmızı/turuncu/sarı vurgu renkleri (çatlak, göz, ışık) */
export const isWarm = (c: RGB) => (c[0] > c[1] * 1.6 && c[0] > 60) || (c[0] > 150 && c[0] > c[2] * 1.6);
const same = (a: RGB, b: RGB) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

/**
 * Doku kalitesi ölçümleri (yüzler ayrı ızgaralar olarak verilir).
 * Pixel art'ta iyi değerler kabaca: renk sayısı < ~30, çok koyu < %3, sert sıçrama < %6,
 * vurgu renginde 2x2 blok < %10, düz vurgu çizgisi < ~6 piksel, tek renk alan < ~12 piksel.
 */
export function textureStats(faces: RGB[][][]): string {
  const colors = new Set<number>();
  let total = 0;
  let dark = 0;
  let warm = 0;
  let pairs = 0;
  let jumps = 0;
  let blocks = 0;
  let longest = 0;
  for (const f of faces) {
    const rows = f.length;
    const cols = f[0]?.length ?? 0;
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const p = f[r][c];
        total++;
        colors.add((p[0] << 16) | (p[1] << 8) | p[2]);
        if (lum(p) < 45) dark++;
        for (const [dr, dc] of [[0, 1], [1, 0]]) {
          const q = f[r + dr]?.[c + dc];
          if (!q) continue;
          pairs++;
          if (Math.abs(lum(p) - lum(q)) > 90) jumps++;
        }
        if (!isWarm(p)) continue;
        warm++;
        if (r + 1 < rows && c + 1 < cols && same(p, f[r][c + 1]) && same(p, f[r + 1][c]) && same(p, f[r + 1][c + 1])) blocks++;
        // bu pikselden başlayan yatay/dikey aynı renk koşusu
        for (const [dr, dc] of [[0, 1], [1, 0]]) {
          let k = 1;
          while (f[r + dr * k]?.[c + dc * k] && same(p, f[r + dr * k][c + dc * k])) k++;
          longest = Math.max(longest, k);
        }
      }
  }
  // Düz tek renk alanlar (vurgu dışı): yalnız 2x2 aynı renk bloğun parçası olan "dolu" pikseller sayılır
  // (derz gibi 1 px çizgiler alan değildir), bunların 4-komşu bağlı en büyük bileşeni ve 12 px'ten büyük
  // bileşenlerdeki piksel oranı.
  let largest = 0;
  let inFlat = 0;
  for (const f of faces) {
    const rows = f.length;
    const cols = f[0]?.length ?? 0;
    const seen = new Uint8Array(rows * cols);
    const solid = new Uint8Array(rows * cols);
    for (let r = 0; r + 1 < rows; r++)
      for (let c = 0; c + 1 < cols; c++)
        if (same(f[r][c], f[r][c + 1]) && same(f[r][c], f[r + 1][c]) && same(f[r][c], f[r + 1][c + 1]))
          for (const i of [r * cols + c, r * cols + c + 1, (r + 1) * cols + c, (r + 1) * cols + c + 1]) solid[i] = 1;
    for (let r0 = 0; r0 < rows; r0++)
      for (let c0 = 0; c0 < cols; c0++) {
        if (seen[r0 * cols + c0] || !solid[r0 * cols + c0] || isWarm(f[r0][c0])) continue;
        const color = f[r0][c0];
        const stack = [[r0, c0]];
        seen[r0 * cols + c0] = 1;
        let size = 0;
        while (stack.length) {
          const [r, c] = stack.pop()!;
          size++;
          for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const rr = r + dr;
            const cc = c + dc;
            if (rr < 0 || cc < 0 || rr >= rows || cc >= cols || seen[rr * cols + cc] || !solid[rr * cols + cc] || !same(color, f[rr][cc])) continue;
            seen[rr * cols + cc] = 1;
            stack.push([rr, cc]);
          }
        }
        largest = Math.max(largest, size);
        if (size > 12) inFlat += size;
      }
  }
  const pct = (a: number, b: number) => (b ? ((100 * a) / b).toFixed(1) : '0');
  return [
    `Ölçüm: ${colors.size} renk | çok koyu %${pct(dark, total)} | sert sıçrama %${pct(jumps, pairs)}`,
    `vurgu (kızıl/sıcak) %${pct(warm, total)} | vurguda 2x2 aynı renk blok %${pct(blocks, warm)} | en uzun düz aynı renk vurgu çizgisi ${longest}px`,
    `en büyük düz tek renk alan ${largest}px | 12 px'ten büyük düz alanlarda %${pct(inFlat, total)}`,
  ].join(' | ');
}
