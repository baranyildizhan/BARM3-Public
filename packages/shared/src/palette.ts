/** Varsayılan palet. Minecraft'ın doğal tonlarına yakın isimli renkler. */
export const DEFAULT_PALETTE: Record<string, string> = {
  white: '#f2f2f2',
  light_gray: '#a8a8a8',
  gray: '#6b6b6b',
  dark_gray: '#3c3c3c',
  black: '#191919',
  red: '#b02e26',
  dark_red: '#6e1a16',
  orange: '#e07a1f',
  yellow: '#f2c933',
  lime: '#80c71f',
  green: '#5e7c16',
  dark_green: '#3a5410',
  cyan: '#169c9c',
  light_blue: '#3ab3da',
  blue: '#3c44aa',
  purple: '#8932b8',
  magenta: '#c74ebd',
  pink: '#f38baa',
  brown: '#835432',
  dark_brown: '#4f3220',
  wood: '#a07c4c',
  dark_wood: '#6b4f2c',
  stone: '#7f7f7f',
  skin: '#e0ac86',
  gold: '#f5d04a',
  iron: '#d8d8d8',
  diamond: '#4ae0d0',
  emerald: '#17dd62',
  leaf: '#4c8a2e',
  bone: '#e8e2c6',
};

const HEX_RE = /^#?([0-9a-fA-F]{6})$/;
const SHORT_HEX_RE = /^#?([0-9a-fA-F]{3})$/;

export function normalizeHex(value: string): string | null {
  const m = HEX_RE.exec(value);
  if (m) return '#' + m[1].toLowerCase();
  const s = SHORT_HEX_RE.exec(value);
  if (s) return '#' + s[1].split('').map((c) => c + c).join('').toLowerCase();
  return null;
}

/** Renk adını veya hex'i #rrggbb'ye çevirir. Bilinmiyorsa null. */
export function resolveColor(palette: Record<string, string>, color: string): string | null {
  if (palette[color]) return palette[color];
  if (color.startsWith('#')) return normalizeHex(color);
  return null;
}

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
