import { Matrix4, Vector3 } from 'three';
import { AXIS_INDEX, cubeMatrix, type Axis, type Cube, type Project } from '@barm3/shared';
import { modelBounds } from './bounds.js';

const CHARSET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@$%&*+=?';

interface Prepared {
  cube: Cube;
  inv: Matrix4;
}

/** Bir renk listesi için okunabilir tek karakterlik kısaltmalar (renk adının ilk harfi öncelikli). */
export function assignChars(colors: string[]): Map<string, string> {
  const used = new Set(['.', '#']);
  const map = new Map<string, string>();
  for (const color of colors) {
    const name = color.replace(/^#/, '');
    const candidates = [...name.toLowerCase(), ...name.toUpperCase(), ...CHARSET];
    const ch = candidates.find((c) => /[a-zA-Z0-9@$%&*+=?]/.test(c) && !used.has(c)) ?? '?';
    used.add(ch);
    map.set(color, ch);
  }
  return map;
}

/**
 * Bir eksene dik tek hücrelik kesiti ASCII olarak verir. Hücre merkezleri örneklenir,
 * küp ve kemik dönüşleri hesaba katılır. Sonraki küp öncekini ezer (çizim sırası).
 */
export function renderSlice(project: Project, axis: Axis, index: number, bone?: string): string {
  const cubes = project.cubes.filter((c) => bone === undefined || c.bone === bone);
  const b = modelBounds(project, new Set(cubes.map((c) => c.id)));
  if (!b) return '(boş: kesitte küp yok)';
  const prepared: Prepared[] = cubes.map((cube) => ({ cube, inv: cubeMatrix(project, cube).invert() }));
  const a = AXIS_INDEX[axis];
  // satır ekseni ve sütun ekseni
  const colAxis = axis === 'x' ? 2 : 0;
  const rowAxis = axis === 'y' ? 2 : 1;
  const lo = (i: number) => Math.floor(b.from[i]);
  const hi = (i: number) => Math.ceil(b.to[i]) - 1;
  if (index < lo(a) || index > hi(a)) return `(boş: ${axis}=${index} model sınırı dışında, ${axis} aralığı ${lo(a)}..${hi(a)})`;

  const cols: number[] = [];
  for (let c = lo(colAxis); c <= hi(colAxis); c++) cols.push(c);
  const rows: number[] = [];
  if (rowAxis === 2) for (let r = lo(2); r <= hi(2); r++) rows.push(r);
  else for (let r = hi(1); r >= lo(1); r--) rows.push(r);

  const grid: (string | null)[][] = [];
  const colorsUsed = new Set<string>();
  const p = new Vector3();
  for (const row of rows) {
    const line: (string | null)[] = [];
    for (const col of cols) {
      const pt = [0, 0, 0];
      pt[a] = index + 0.5;
      pt[colAxis] = col + 0.5;
      pt[rowAxis] = row + 0.5;
      let hit: string | null = null;
      for (const { cube, inv } of prepared) {
        p.set(pt[0], pt[1], pt[2]).applyMatrix4(inv);
        const inf = cube.inflate ?? 0;
        const q = [p.x, p.y, p.z];
        let inside = true;
        for (let i = 0; i < 3; i++) {
          const mn = Math.min(cube.from[i], cube.to[i]) - inf;
          const mx = Math.max(cube.from[i], cube.to[i]) + inf;
          if (q[i] < mn || q[i] > mx) {
            inside = false;
            break;
          }
        }
        if (inside) hit = cube.color;
      }
      if (hit) colorsUsed.add(hit);
      line.push(hit);
    }
    grid.push(line);
  }
  const chars = assignChars([...colorsUsed]);
  const colName = 'xyz'[colAxis];
  const rowName = 'xyz'[rowAxis];
  const width = Math.max(...rows.map((r) => String(r).length));
  const out: string[] = [];
  out.push(
    `Kesit ${axis}=${index}${bone ? ` (kemik ${bone})` : ''}: sütunlar ${colName}=${cols[0]}..${cols[cols.length - 1]} (soldan sağa), ` +
      `satırlar ${rowName}=${rows[0]}..${rows[rows.length - 1]} (yukarıdan aşağı)`,
  );
  out.push(' '.repeat(width + 1) + cols.map((c) => (c % 5 === 0 ? '|' : ' ')).join('') + `   (| = ${colName} 5'in katı)`);
  rows.forEach((row, i) => {
    out.push(String(row).padStart(width) + ' ' + grid[i].map((c) => (c ? chars.get(c)! : '.')).join(''));
  });
  out.push('Lejant: ' + [...chars].map(([color, ch]) => `${ch}=${color}`).join(', ') + ', .=boş');
  return out.join('\n');
}
