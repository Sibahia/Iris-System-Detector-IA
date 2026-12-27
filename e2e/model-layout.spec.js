// @ts-check
const { test, expect } = require('@playwright/test');
const {
  ROUTES,
  attachErrorCollectors,
  expectNoErrors,
  waitForRouteReady,
  expectNoHorizontalOverflow,
  takeEvidence,
} = require('./helpers');

const ROUTE_BY_SLUG = Object.fromEntries(ROUTES.map((r) => [r.slug, r]));

const LONG_SUMMARY =
  'Detecta personas, armas de fuego, armas blancas, vehículos, objetos abandonados y comportamientos sospechosos como asaltos, peleas, secuestros, terrorismo o robos en imágenes, videos y transmisiones en tiempo real; además genera alertas por aglomeración, proximidad y presencia de personas armadas para supervisión general y contextos complejos de seguridad.';

async function useLongModelSummary(page, summary = LONG_SUMMARY) {
  await page.route('**/models', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.details['best.pt'].info.summary = summary;
    await route.fulfill({ response, json: data });
  });
}

async function waitForModels(page) {
  await expect(page.locator('#model-select option')).toHaveCount(4, {
    timeout: 10_000,
  });
  await expect(page.locator('[data-model-info-open]')).toBeEnabled();
}

async function readStreamGeometry(page) {
  return page.evaluate(() => {
    const rect = (el) => {
      if (!el) return null;
      const box = el.getBoundingClientRect();
      return {
        top: Math.round(box.top),
        bottom: Math.round(box.bottom),
        left: Math.round(box.left),
        right: Math.round(box.right),
        width: Math.round(box.width),
        height: Math.round(box.height),
      };
    };
    const select = (id) => document.getElementById(id);
    const summary = document.getElementById('model-summary');
    const meta = summary ? summary.closest('.model-field__meta') : null;
    const grid = meta ? meta.closest('.grid') : null;
    const trigger = document.querySelector('[data-model-info-open]');
    const slider = document.getElementById('confidence-slider');

    return {
      selects: [
        rect(select('sourceSelect')),
        rect(select('cameraSelect')),
        rect(select('model-select')),
        rect(select('sensitivitySelect')),
      ],
      meta: rect(meta),
      grid: rect(grid),
      summary: rect(summary),
      summaryScroll: summary
        ? { scrollHeight: summary.scrollHeight, clientHeight: summary.clientHeight }
        : null,
      trigger: rect(trigger),
      slider: rect(slider),
    };
  });
}

test('stream: selects alineados y descripción del modelo en fila completa', async ({
  page,
}) => {
  const errors = attachErrorCollectors(page);
  await useLongModelSummary(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/stream-analysis', { waitUntil: 'load' });
  await waitForRouteReady(page, ROUTE_BY_SLUG['stream-analysis']);
  await waitForModels(page);
  await expect(page.locator('#model-summary')).toHaveText(LONG_SUMMARY);

  const geometry = await readStreamGeometry(page);
  expect(geometry.meta).not.toBeNull();
  expect(geometry.grid).not.toBeNull();

  const tops = geometry.selects.map((item) => item.top);
  const heights = geometry.selects.map((item) => item.height);
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);

  const selectBottom = Math.max(...geometry.selects.map((item) => item.bottom));
  expect(geometry.meta.top).toBeGreaterThanOrEqual(selectBottom);
  expect(Math.abs(geometry.meta.left - geometry.grid.left)).toBeLessThanOrEqual(1);
  expect(Math.abs(geometry.meta.right - geometry.grid.right)).toBeLessThanOrEqual(1);
  expect(geometry.slider.top).toBeGreaterThanOrEqual(geometry.meta.bottom);
  expect(geometry.trigger.top).toBeGreaterThanOrEqual(geometry.meta.top);
  expect(geometry.trigger.bottom).toBeLessThanOrEqual(geometry.meta.bottom);
  expect(geometry.summaryScroll.scrollHeight).toBeLessThanOrEqual(
    geometry.summaryScroll.clientHeight + 1
  );

  await expectNoHorizontalOverflow(page, 'stream con descripción larga');
  await takeEvidence(page, 'model-layout-stream-desktop.png');
  expectNoErrors(errors, 'layout de modelos en stream');
});

test('stream: descripción del modelo se adapta en tablet y móvil sin romper el orden', async ({
  page,
}) => {
  const errors = attachErrorCollectors(page);
  await useLongModelSummary(page);

  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto('/stream-analysis', { waitUntil: 'load' });
  await waitForRouteReady(page, ROUTE_BY_SLUG['stream-analysis']);
  await waitForModels(page);

  const tablet = await readStreamGeometry(page);
  expect(Math.abs(tablet.selects[2].top - tablet.selects[3].top)).toBeLessThanOrEqual(1);
  expect(Math.abs(tablet.selects[2].height - tablet.selects[3].height)).toBeLessThanOrEqual(1);
  const tabletSelectsBottom = Math.max(...tablet.selects.map((item) => item.bottom));
  expect(tablet.meta.top).toBeGreaterThanOrEqual(tabletSelectsBottom);
  expect(Math.abs(tablet.meta.left - tablet.grid.left)).toBeLessThanOrEqual(1);
  expect(Math.abs(tablet.meta.right - tablet.grid.right)).toBeLessThanOrEqual(1);
  await expectNoHorizontalOverflow(page, 'stream tablet con descripción larga');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/stream-analysis', { waitUntil: 'load' });
  await waitForRouteReady(page, ROUTE_BY_SLUG['stream-analysis']);
  await waitForModels(page);

  const mobile = await readStreamGeometry(page);
  expect(mobile.selects[2].bottom).toBeLessThanOrEqual(mobile.meta.top);
  expect(mobile.meta.bottom).toBeLessThanOrEqual(mobile.selects[3].top);
  expect(Math.abs(mobile.meta.left - mobile.grid.left)).toBeLessThanOrEqual(1);
  expect(Math.abs(mobile.meta.right - mobile.grid.right)).toBeLessThanOrEqual(1);
  await expectNoHorizontalOverflow(page, 'stream móvil con descripción larga');

  expectNoErrors(errors, 'layout de modelos responsive en stream');
});

test('imagen y video limitan el resumen a tres líneas y conservan el texto completo en el modal', async ({
  page,
}) => {
  const errors = attachErrorCollectors(page);
  await useLongModelSummary(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  for (const item of [
    { path: '/image-analysis', slug: 'image-analysis' },
    { path: '/video-analysis', slug: 'video-analysis' },
  ]) {
    await page.goto(item.path, { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG[item.slug]);
    await waitForModels(page);

    const summary = page.locator('#model-summary');
    await expect(summary).toHaveText(LONG_SUMMARY);
    const metrics = await summary.evaluate((element) => {
      const styles = getComputedStyle(element);
      return {
        clientHeight: element.clientHeight,
        scrollHeight: element.scrollHeight,
        lineHeight: Number.parseFloat(styles.lineHeight),
        title: element.title,
      };
    });
    expect(metrics.clientHeight, `${item.path}: alto máximo de 3 líneas`).toBeLessThanOrEqual(
      metrics.lineHeight * 3 + 2
    );
    expect(metrics.scrollHeight, `${item.path}: resumen truncado visualmente`).toBeGreaterThan(
      metrics.clientHeight
    );
    expect(metrics.title, `${item.path}: título con texto completo`).toBe(LONG_SUMMARY);

    const trigger = page.locator('[data-model-info-open]');
    const summaryBox = await summary.boundingBox();
    const triggerBox = await trigger.boundingBox();
    expect(summaryBox).not.toBeNull();
    expect(triggerBox).not.toBeNull();
    expect(triggerBox.y).toBeGreaterThanOrEqual(summaryBox.y + summaryBox.height - 1);

    await trigger.click();
    const dialog = page.locator('#model-info-dialog');
    await expect(dialog).toBeVisible();
    await expect(page.locator('#model-info-summary')).toHaveText(LONG_SUMMARY);
    await dialog.locator('button:has-text("Cerrar")').click();
    await expect(dialog).toBeHidden();

    await expectNoHorizontalOverflow(page, `${item.path} con descripción larga`);
  }

  expectNoErrors(errors, 'resumen compacto de modelos');
});
