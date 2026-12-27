// @ts-check
const { expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { EXPECTED_FOCUS } = require('./fixtures');

const EVIDENCE_DIR = path.join(__dirname, '..', 'test-results', 'evidence');

const ROUTES = [
  { slug: 'home', path: '/', expectedText: /Selecciona una opción/ },
  { slug: 'image-analysis', path: '/image-analysis', expectedText: /Analizar imagen/ },
  { slug: 'video-analysis', path: '/video-analysis', expectedText: /Analizar video/ },
  { slug: 'stream-analysis', path: '/stream-analysis', expectedText: /Monitoreo en tiempo real/ },
  { slug: 'live', path: '/live', expectedText: /Monitoreo en vivo/ },
  { slug: 'logs', path: '/logs', expectedText: /Historial/ },
  { slug: 'terminal-logs', path: '/terminal-logs', expectedText: /Logs del sistema/ },
  { slug: 'contributors', path: '/contributors', expectedText: /Contribuidores/ },
];

const MOBILE_VIEWPORTS = [
  { name: '375x812', width: 375, height: 812 },
  { name: '390x844', width: 390, height: 844 },
  { name: '360x800', width: 360, height: 800 },
];

const DESKTOP_VIEWPORT = { name: 'desktop', width: 1440, height: 900 };
const MOBILE_VIEWPORT = { name: '390x844', width: 390, height: 844 };

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc ^= buffer[i];
    for (let k = 0; k < 8; k++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lengthBuf = Buffer.alloc(4);
  lengthBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lengthBuf, typeBuf, data, crcBuf]);
}

/**
 * Genera una imagen PNG oscura de muestra (fondo #0c0e10 con cajas de
 * detección naranjas) para que las capturas E2E reflejen la UI real.
 */
function createSamplePng(width = 640, height = 360) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);

  const setPixel = (x, y, r, g, b) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const offset = y * stride + 1 + x * 4;
    raw[offset] = r;
    raw[offset + 1] = g;
    raw[offset + 2] = b;
    raw[offset + 3] = 255;
  };

  const fillRect = (x, y, w, h, color) => {
    for (let py = y; py < y + h; py++) {
      for (let px = x; px < x + w; px++) {
        setPixel(px, py, color[0], color[1], color[2]);
      }
    }
  };

  const strokeRect = (x, y, w, h, color, thickness = 4) => {
    fillRect(x, y, w, thickness, color);
    fillRect(x, y + h - thickness, w, thickness, color);
    fillRect(x, y, thickness, h, color);
    fillRect(x + w - thickness, y, thickness, h, color);
  };

  for (let y = 0; y < height; y++) {
    const t = y / (height - 1);
    const base = [
      Math.round(12 + 18 * t),
      Math.round(14 + 18 * t),
      Math.round(16 + 17 * t),
    ];
    for (let x = 0; x < width; x++) {
      const grid = x % 40 === 0 || y % 40 === 0 ? 4 : 0;
      setPixel(x, y, base[0] + grid, base[1] + grid, base[2] + grid);
    }
  }

  const orange = [255, 140, 0];
  const personColor = [126, 118, 110];
  const chairColor = [96, 104, 116];

  // Caja 1 con silueta de persona
  fillRect(148, 112, 36, 36, personColor);
  fillRect(134, 156, 64, 86, personColor);
  strokeRect(70, 60, 165, 235, orange, 4);

  // Caja 2 con silueta de objeto
  fillRect(395, 150, 74, 16, chairColor);
  fillRect(390, 166, 12, 64, chairColor);
  fillRect(462, 166, 12, 64, chairColor);
  fillRect(404, 200, 56, 46, chairColor);
  strokeRect(335, 95, 190, 185, orange, 4);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const SAMPLE_IMAGE_BUFFER = createSamplePng();
const SAMPLE_IMAGE_DATA_URI =
  'data:image/png;base64,' + SAMPLE_IMAGE_BUFFER.toString('base64');

function attachErrorCollectors(page) {
  const errors = { console: [], page: [], http: [], favicon404: false };

  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const locationUrl = msg.location()?.url || '';
    if (locationUrl.endsWith('/favicon.ico')) {
      // Chrome headed pide /favicon.ico; la app no sirve uno y el navegador
      // registra un 404 genérico que no proviene de la UI.
      errors.favicon404 = true;
      return;
    }
    errors.console.push(msg.text());
  });
  page.on('pageerror', (err) => {
    errors.page.push(err.message);
  });
  page.on('response', (response) => {
    const url = response.url();
    if (response.status() >= 400) {
      if (url.endsWith('/favicon.ico')) {
        // Chrome headed pide /favicon.ico; la app no sirve uno y el navegador
        // registra un "Failed to load resource" genérico que no es de la UI.
        errors.favicon404 = true;
      } else {
        errors.http.push(`${response.status()} ${url}`);
      }
    }
  });

  return errors;
}

function expectNoErrors(errors, label) {
  let consoleErrors = errors.console;
  if (errors.favicon404 && errors.http.length === 0) {
    consoleErrors = consoleErrors.filter(
      (text) => !/Failed to load resource.*404/.test(text)
    );
  }
  const total =
    consoleErrors.length + errors.page.length + errors.http.length;
  const detail = [
    consoleErrors.length
      ? `consola:\n  - ${consoleErrors.join('\n  - ')}`
      : '',
    errors.page.length ? `pageerror:\n  - ${errors.page.join('\n  - ')}` : '',
    errors.http.length ? `HTTP >= 400:\n  - ${errors.http.join('\n  - ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  expect(total, `${label}: se detectaron errores:\n${detail}`).toBe(0);
}

async function waitForRouteReady(page, route) {
  await page.waitForLoadState('load');
  await expect(page.locator('body')).toContainText(route.expectedText, {
    timeout: 15_000,
  });
}

async function measureOverflow(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const doc = document.documentElement;
    const body = document.body;
    const scrollWidth = Math.max(
      doc.scrollWidth,
      body ? body.scrollWidth : 0
    );
    const offenders = [];

    const isVisible = (el) => {
      const style = getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        Number(style.opacity) === 0 ||
        style.pointerEvents === 'none'
      ) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const insideHorizontalScroller = (el) => {
      let parent = el.parentElement;
      while (parent && parent !== document.body) {
        const style = getComputedStyle(parent);
        if (
          /(auto|scroll)/.test(style.overflowX) &&
          parent.scrollWidth > parent.clientWidth + 1
        ) {
          return true;
        }
        parent = parent.parentElement;
      }
      return false;
    };

    const interactive = document.querySelectorAll(
      'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [tabindex]:not([tabindex="-1"])'
    );
    for (const el of interactive) {
      if (!isVisible(el)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.right > vw + 1 || rect.left < -1) {
        if (insideHorizontalScroller(el)) continue;
        offenders.push({
          tag: el.tagName.toLowerCase(),
          id: el.id || '',
          text: (el.innerText || el.getAttribute('aria-label') || '')
            .trim()
            .slice(0, 60),
          left: Math.round(rect.left),
          right: Math.round(rect.right),
        });
      }
    }

    return { innerWidth: vw, scrollWidth, offenders };
  });
}

async function expectNoHorizontalOverflow(page, label) {
  const result = await measureOverflow(page);
  expect(
    result.scrollWidth,
    `${label}: scrollWidth (${result.scrollWidth}) > innerWidth (${result.innerWidth})`
  ).toBeLessThanOrEqual(result.innerWidth + 1);
  expect(
    result.offenders,
    `${label}: controles fuera del viewport: ${JSON.stringify(result.offenders)}`
  ).toEqual([]);
}

async function expectDecorativeIconsHidden(page, label) {
  const visibleUnhidden = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('.material-symbols-outlined, svg.icon'))
      .filter((icon) => icon.getAttribute('aria-hidden') !== 'true')
      .map((icon) => {
        if (icon.tagName.toLowerCase() === 'svg') {
          const use = icon.querySelector('use');
          return use
            ? use.getAttribute('href') || use.getAttribute('xlink:href') || 'svg.icon'
            : 'svg.icon';
        }
        return (icon.textContent || '').trim();
      });
  });
  expect(
    visibleUnhidden,
    `${label}: iconos decorativos sin aria-hidden: ${JSON.stringify(visibleUnhidden)}`
  ).toEqual([]);
}

/**
 * Recorre con Tab hasta que el elemento indicado reciba foco por teclado
 * (`:focus-visible`). Devuelve true si lo consigue; lanza si se agota el límite.
 */
async function focusWithKeyboard(page, selector, options = {}) {
  const { blur = true, maxTabs = 80 } = options;
  if (blur) {
    await page.evaluate(() => {
      const active = document.activeElement;
      if (active && active !== document.body && typeof active.blur === 'function') {
        active.blur();
      }
    });
  }
  for (let attempt = 0; attempt < maxTabs; attempt += 1) {
    await page.keyboard.press('Tab');
    const hit = await page.evaluate((target) => {
      const active = document.activeElement;
      if (!active || active === document.body) return false;
      if (!active.matches || !active.matches(target)) return false;
      return active.matches(':focus-visible');
    }, selector);
    if (hit) return true;
  }
  throw new Error(
    `No se pudo enfocar ${selector} con foco visible usando Tab (${maxTabs} intentos)`
  );
}

async function readActiveFocus(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return {
      tag: el.tagName.toLowerCase(),
      id: el.id || '',
      text: (el.innerText || el.getAttribute('aria-label') || '')
        .trim()
        .slice(0, 60),
      focusVisible: el.matches(':focus-visible'),
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
      outlineColor: style.outlineColor,
      outlineOffset: style.outlineOffset,
      boxShadow: style.boxShadow,
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
  });
}

function expectVisibleFocus(focus, label) {
  expect(focus, `${label}: no hay elemento activo`).not.toBeNull();
  expect(focus.focusVisible, `${label}: :focus-visible`).toBe(true);
  expect(focus.outlineStyle, `${label}: outline-style`).toBe(
    EXPECTED_FOCUS.outlineStyle
  );
  expect(focus.outlineWidth, `${label}: outline-width`).toBe(
    EXPECTED_FOCUS.outlineWidth
  );
  expect(focus.outlineColor, `${label}: outline-color`).toBe(
    EXPECTED_FOCUS.outlineColor
  );
  expect(focus.outlineOffset, `${label}: outline-offset`).toBe(
    EXPECTED_FOCUS.outlineOffset
  );
}

async function takeEvidence(page, filename) {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  const filePath = path.join(EVIDENCE_DIR, filename);
  // Espera a que terminen las animaciones de entrada (fade-in) para que la
  // captura muestre el estado final y no tarjetas a medio aparecer.
  await page
    .waitForFunction(
      () => {
        const nodes = Array.from(
          document.querySelectorAll('.animate-fade-in-up')
        );
        return nodes.every(
          (el) => Number(getComputedStyle(el).opacity) >= 0.99
        );
      },
      { timeout: 4000 }
    )
    .catch(() => {});
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: filePath, fullPage: true });
  return filePath;
}

module.exports = {
  ROUTES,
  MOBILE_VIEWPORTS,
  DESKTOP_VIEWPORT,
  MOBILE_VIEWPORT,
  EXPECTED_FOCUS,
  SAMPLE_IMAGE_DATA_URI,
  SAMPLE_IMAGE_BUFFER,
  EVIDENCE_DIR,
  attachErrorCollectors,
  expectNoErrors,
  waitForRouteReady,
  measureOverflow,
  expectNoHorizontalOverflow,
  expectDecorativeIconsHidden,
  focusWithKeyboard,
  readActiveFocus,
  expectVisibleFocus,
  takeEvidence,
};
