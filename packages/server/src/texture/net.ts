import { faceTexelSize, type Cube, type FaceName } from '@barm3/shared';

/**
 * Küpün açılımı (yüzlerin kendi paint_face yönünde, döndürülmeden):
 *
 *            [ up  ]
 *   [north][west][south][east]
 *            [down ]
 *
 * Orta şerit kesintisiz sarılır (north'un sağı west'in solu, ... east'in sağı north'un solu);
 * up ve down south'un üst/alt kenarına bitişiktir. Böylece desen köşelerden kesintisiz geçer.
 */
export interface NetLayout {
  width: number;
  height: number;
  faces: Array<{ face: FaceName; x: number; y: number; cols: number; rows: number }>;
}

export function netLayout(cube: Pick<Cube, 'from' | 'to'>): NetLayout {
  const [w, h] = faceTexelSize(cube, 'north');
  const [d] = faceTexelSize(cube, 'east');
  const faces: NetLayout['faces'] = [
    { face: 'north', x: 0, y: d, cols: w, rows: h },
    { face: 'west', x: w, y: d, cols: d, rows: h },
    { face: 'south', x: w + d, y: d, cols: w, rows: h },
    { face: 'east', x: 2 * w + d, y: d, cols: d, rows: h },
    { face: 'up', x: w + d, y: 0, cols: w, rows: d },
    { face: 'down', x: w + d, y: d + h, cols: w, rows: d },
  ];
  return { width: 2 * w + 2 * d, height: 2 * d + h, faces: faces.filter((f) => f.cols > 0 && f.rows > 0) };
}

/** Açılım koordinatı → (yüz, sütun, satır); boş alan ise null. */
export function netToFace(layout: NetLayout, x: number, y: number): { face: FaceName; c: number; r: number } | null {
  for (const f of layout.faces)
    if (x >= f.x && x < f.x + f.cols && y >= f.y && y < f.y + f.rows) return { face: f.face, c: x - f.x, r: y - f.y };
  return null;
}
