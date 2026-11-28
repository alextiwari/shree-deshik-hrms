/** Theme builder (Module 21): validates palettes, derives CSS variables / Flutter colors, checks contrast. */
export const THEME_KEYS = ['primary', 'primaryText', 'secondary', 'accent', 'background', 'surface', 'surfaceAlt', 'text', 'textMuted', 'border', 'success', 'warning', 'danger', 'sidebar', 'sidebarText'] as const;
export type ThemeKey = typeof THEME_KEYS[number];
export type Palette = Record<ThemeKey, string>;

const HEX = /^#([0-9a-fA-F]{6})$/;
export function isHex(c: unknown): c is string { return typeof c === 'string' && HEX.test(c); }

function lum(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
export function contrastRatio(a: string, b: string) { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; }

export function validatePalette(p: any): { errors: string[]; warnings: string[] } {
  const errors: string[] = [], warnings: string[] = [];
  for (const k of THEME_KEYS) if (!isHex(p?.[k])) errors.push(`${k} must be a #RRGGBB colour`);
  if (errors.length) return { errors, warnings };
  const checks: [ThemeKey, ThemeKey, number][] = [['text', 'background', 4.5], ['text', 'surface', 4.5], ['primaryText', 'primary', 3], ['sidebarText', 'sidebar', 4.5], ['textMuted', 'surface', 3]];
  for (const [f, b, min] of checks) { const r = contrastRatio(p[f], p[b]); if (r < min) warnings.push(`Low contrast ${f}/${b}: ${r}:1 (recommended ≥ ${min}:1)`); }
  return { errors, warnings };
}

export function toCssVars(p: Palette): string {
  return THEME_KEYS.map(k => `--c-${k.replace(/[A-Z]/g, m => '-' + m.toLowerCase())}: ${p[k]};`).join(' ');
}
export function toFlutterArgb(p: Palette): Record<string, string> {
  const o: Record<string, string> = {}; for (const k of THEME_KEYS) o[k] = '0xFF' + p[k].slice(1).toUpperCase(); return o;
}

export const SHREE_DESHIK_LIGHT: Palette = {
  primary: '#E06A37', primaryText: '#FFFFFF', secondary: '#14264B', accent: '#F2A33A', background: '#F4F6FA', surface: '#FFFFFF', surfaceAlt: '#F8F9FC',
  text: '#16213A', textMuted: '#5B6680', border: '#E2E6EE', success: '#16834A', warning: '#B26A00', danger: '#C0362C', sidebar: '#14264B', sidebarText: '#E8ECF5',
};
export const SHREE_DESHIK_DARK: Palette = {
  primary: '#F07A45', primaryText: '#1A1208', secondary: '#9DB4E6', accent: '#F2A33A', background: '#0D1424', surface: '#151E33', surfaceAlt: '#1B2640',
  text: '#E8ECF5', textMuted: '#A3AEC6', border: '#27324D', success: '#3FBF7F', warning: '#E8A33A', danger: '#F06A5E', sidebar: '#0A1020', sidebarText: '#D5DCEB',
};
