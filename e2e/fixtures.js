// @ts-check
/**
 * Tokens, geometría y utilidades de color compartidas por la suite E2E.
 *
 * Este módulo es puro (no requiere otros helpers) para evitar ciclos de
 * require: `e2e/helpers.js` importa `EXPECTED_FOCUS` desde aquí y los specs
 * importan el resto de constantes directamente.
 */

/** Colores computados (formato CSS `rgb(...)` / `rgba(...)`) del sistema de botones. */
const BUTTON_COLORS = {
  primary: 'rgb(255, 140, 0)',
  primaryHover: 'rgb(255, 160, 46)',
  onPrimary: 'rgb(17, 20, 21)',
  danger: 'rgb(220, 38, 38)',
  dangerHover: 'rgb(185, 28, 28)',
  white: 'rgb(255, 255, 255)',
  ghostHover: 'rgba(255, 255, 255, 0.08)',
  ghostMutedFg: 'rgb(221, 193, 174)',
  onSurface: 'rgb(226, 226, 228)',
  transparent: 'rgba(0, 0, 0, 0)',
  secondaryBg: 'rgba(255, 255, 255, 0.1)',
  secondaryBorder: 'rgba(255, 255, 255, 0.2)',
  secondaryHoverBg: 'rgba(255, 255, 255, 0.16)',
  secondaryHoverBorder: 'rgba(255, 255, 255, 0.3)',
  dangerSoftBg: 'rgba(220, 38, 38, 0.14)',
  dangerSoftHoverBg: 'rgba(220, 38, 38, 0.26)',
  dangerSoftBorder: 'rgba(248, 113, 113, 0.45)',
  dangerSoftHoverBorder: 'rgba(248, 113, 113, 0.65)',
  dangerSoftFg: 'rgb(255, 180, 171)',
  toggleSelectedBg: 'rgba(255, 140, 0, 0.16)',
  toggleSelectedHoverBg: 'rgba(255, 140, 0, 0.24)',
  toggleSelectedBorder: 'rgba(255, 140, 0, 0.55)',
  toggleSelectedFg: 'rgb(255, 177, 92)',
  toggleIdleBg: 'rgba(0, 0, 0, 0)',
  toggleIdleBorder: 'rgba(255, 255, 255, 0.16)',
  toggleIdleFg: 'rgb(221, 193, 174)',
};

/** Geometría (px) del sistema de botones: base 44/10/18 y `.btn-sm` 36/8/16. */
const BUTTON_METRICS = {
  radius: { base: 10, small: 8 },
  height: { base: 44, small: 36, control: 44 },
  icon: { base: 18, small: 16 },
  headerAction: {
    radius: 10,
    height: { desktop: 44, mobile: 36 },
    icon: { desktop: 18, mobile: 16 },
  },
  modalClose: {
    size: { desktop: 44, mobile: 36 },
    radius: { desktop: 10, mobile: 8 },
    icon: { desktop: 18, mobile: 16 },
  },
  modelTrigger: { height: 36, radius: 8, icon: 16 },
  dropzone: { radius: 16 },
};

const FOCUS_RING = {
  style: 'solid',
  width: '2px',
  offset: '2px',
};

/** Anillo de foco único derivado del color primario compartido. */
const EXPECTED_FOCUS = {
  outlineStyle: FOCUS_RING.style,
  outlineWidth: FOCUS_RING.width,
  outlineColor: BUTTON_COLORS.primary,
  outlineOffset: FOCUS_RING.offset,
};

function parseColor(value) {
  const match = String(value).match(/rgba?\(([^)]+)\)/);
  if (!match) return null;
  const parts = match[1]
    .split(/[,/\s]+/)
    .filter(Boolean)
    .map(Number);
  return { r: parts[0], g: parts[1], b: parts[2] };
}

function relativeLuminance({ r, g, b }) {
  const channel = (value) => {
    const normalized = value / 255;
    return normalized <= 0.03928
      ? normalized / 12.92
      : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(foreground, background) {
  const fg = relativeLuminance(parseColor(foreground));
  const bg = relativeLuminance(parseColor(background));
  const lighter = Math.max(fg, bg);
  const darker = Math.min(fg, bg);
  return (lighter + 0.05) / (darker + 0.05);
}

module.exports = {
  BUTTON_COLORS,
  BUTTON_METRICS,
  EXPECTED_FOCUS,
  contrastRatio,
};
