// @ts-check
const { test, expect } = require('@playwright/test');
const {
  ROUTES,
  MOBILE_VIEWPORTS,
  DESKTOP_VIEWPORT,
  attachErrorCollectors,
  expectNoErrors,
  waitForRouteReady,
  expectNoHorizontalOverflow,
  takeEvidence,
} = require('./helpers');

test.describe('Responsive móvil y escritorio', () => {
  for (const route of ROUTES) {
    test(`${route.slug} sin desbordamiento horizontal en escritorio`, async ({
      page,
    }) => {
      await page.setViewportSize({
        width: DESKTOP_VIEWPORT.width,
        height: DESKTOP_VIEWPORT.height,
      });
      const errors = attachErrorCollectors(page);

      await page.goto(route.path, { waitUntil: 'load' });
      await waitForRouteReady(page, route);
      await expectNoHorizontalOverflow(page, `desktop ${route.path}`);
      await takeEvidence(page, `desktop-${route.slug}.png`);

      expectNoErrors(errors, `desktop ${route.path}`);
    });

    test(`${route.slug} sin desbordamiento horizontal en móvil`, async ({
      page,
    }) => {
      test.setTimeout(120_000);
      const errors = attachErrorCollectors(page);

      for (const viewport of MOBILE_VIEWPORTS) {
        await page.setViewportSize({
          width: viewport.width,
          height: viewport.height,
        });
        await page.goto(route.path, { waitUntil: 'load' });
        await waitForRouteReady(page, route);
        await expectNoHorizontalOverflow(
          page,
          `${viewport.name} ${route.path}`
        );
        if (viewport.name === '390x844') {
          await takeEvidence(page, `mobile-${viewport.name}-${route.slug}.png`);
        }
      }

      expectNoErrors(errors, `móvil ${route.path}`);
    });
  }

  test('las utilidades de grid responsive apilan las clases en móvil', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/image-analysis', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTES.find((r) => r.slug === 'image-analysis'));

    const gridStyles = await page.evaluate(() => {
      // La sección de resultados está oculta sin análisis; la mostramos vacía
      // para que el navegador resuelva las columnas reales del grid.
      document.getElementById('results-section')?.classList.remove('hidden');
      const metrics = document.getElementById('metrics-grid');
      const cards = document.getElementById('class-cards');
      const read = (el) => (el ? getComputedStyle(el).gridTemplateColumns : '');
      return {
        metricsClass: metrics ? metrics.className : '',
        cardsClass: cards ? cards.className : '',
        metricsColumns: read(metrics),
        cardsColumns: read(cards),
      };
    });

    expect(gridStyles.metricsClass).toContain('metrics-grid');
    expect(gridStyles.cardsClass).toContain('class-cards-grid');
    // En 375px el grid de métricas usa 2 columnas y el de clases 1.
    expect(gridStyles.metricsColumns.split(' ').length).toBe(2);
    expect(gridStyles.cardsColumns.split(' ').length).toBe(1);
  });
});
