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

  test('la portada conserva el bento grid grande, hero centrado e iconos animados', async ({
    page,
  }) => {
    const measureHome = () =>
      page.evaluate(() => {
        const grids = Array.from(document.querySelectorAll('.home-cards'));
        const nav = grids[0] || null;
        const cards = nav ? Array.from(nav.querySelectorAll('.home-card')) : [];
        const hero = document.querySelector('.home-hero');
        const heroTitle = hero ? hero.querySelector('h1') : null;
        const heroSubtitle = hero ? hero.querySelector('.page-subtitle') : null;
        const heroBrand = hero ? hero.querySelector('.home-hero__brand') : null;
        const navRect = nav ? nav.getBoundingClientRect() : null;
        const gridMid = navRect ? (navRect.left + navRect.right) / 2 : null;
        const centerOffset = (el) => {
          if (!el || gridMid === null) return null;
          const rect = el.getBoundingClientRect();
          return Math.round(Math.abs((rect.left + rect.right) / 2 - gridMid));
        };
        const columns = nav
          ? getComputedStyle(nav).gridTemplateColumns
              .trim()
              .split(/\s+/)
              .filter(Boolean).length
          : 0;
        const firstTitle = cards[0]
          ? cards[0].querySelector('.home-card__title')
          : null;
        return {
          gridCount: grids.length,
          columns,
          hero: {
            textAlign: hero ? getComputedStyle(hero).textAlign : '',
            titleOffset: centerOffset(heroTitle),
            subtitleOffset: centerOffset(heroSubtitle),
            brandOffset: centerOffset(heroBrand),
          },
          titleFontSize: firstTitle
            ? getComputedStyle(firstTitle).fontSize
            : '',
          cards: cards.map((card) => {
            const rect = card.getBoundingClientRect();
            const icon = card.querySelector('.home-card__icon');
            const iconRect = icon ? icon.getBoundingClientRect() : null;
            return {
              width: Math.round(rect.width),
              height: Math.round(rect.height),
              top: Math.round(rect.top),
              icon: iconRect ? Math.round(iconRect.width) : 0,
            };
          }),
        };
      });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTES.find((r) => r.slug === 'home'));

    const desktop = await measureHome();
    expect(desktop.gridCount).toBe(1);
    expect(desktop.columns).toBe(6);
    expect(desktop.cards).toHaveLength(5);
    expect(desktop.hero.textAlign).toBe('center');
    expect(desktop.hero.titleOffset).toBeLessThanOrEqual(2);
    expect(desktop.hero.subtitleOffset).toBeLessThanOrEqual(2);
    expect(desktop.hero.brandOffset).toBeLessThanOrEqual(2);
    expect(desktop.titleFontSize).toBe('24px');

    const firstRow = desktop.cards.slice(0, 3);
    const secondRow = desktop.cards.slice(3);
    expect(new Set(firstRow.map((card) => card.top)).size).toBe(1);
    expect(new Set(secondRow.map((card) => card.top)).size).toBe(1);
    expect(secondRow[0].top).toBeGreaterThan(firstRow[0].top);

    for (const card of desktop.cards) {
      expect(card.width).toBeGreaterThanOrEqual(290);
      expect(card.height).toBeGreaterThanOrEqual(240);
      expect(card.icon).toBe(96);
    }
    expect(secondRow[0].width).toBeGreaterThan(firstRow[0].width);

    const firstCard = page.locator('.home-card').first();
    const iconScale = () =>
      firstCard.locator('.home-card__icon').evaluate((el) => {
        const transform = getComputedStyle(el).transform;
        if (!transform || transform === 'none') return 1;
        const match = transform.match(/matrix\(([^)]+)\)/);
        if (!match) return 1;
        return Number(match[1].split(',')[0]);
      });
    await firstCard.hover();
    await expect.poll(iconScale, { timeout: 1500 }).toBeGreaterThan(1.05);
    await page.mouse.move(0, 0);
    await expect.poll(iconScale, { timeout: 1500 }).toBeLessThan(1.02);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTES.find((r) => r.slug === 'home'));

    const mobile = await measureHome();
    expect(mobile.gridCount).toBe(1);
    expect(mobile.columns).toBe(1);
    expect(mobile.cards).toHaveLength(5);
    expect(mobile.hero.textAlign).toBe('center');
    expect(mobile.hero.titleOffset).toBeLessThanOrEqual(2);
    expect(mobile.hero.subtitleOffset).toBeLessThanOrEqual(2);
    expect(mobile.hero.brandOffset).toBeLessThanOrEqual(2);
    expect(mobile.titleFontSize).toBe('20px');
    for (const card of mobile.cards) {
      expect(card.width).toBeGreaterThanOrEqual(320);
      expect(card.height).toBeGreaterThanOrEqual(200);
      expect(card.icon).toBe(80);
    }
  });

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
