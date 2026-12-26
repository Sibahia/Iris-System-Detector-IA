// @ts-check
const { test, expect } = require('@playwright/test');
const {
  ROUTES,
  attachErrorCollectors,
  expectNoErrors,
  waitForRouteReady,
} = require('./helpers');

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };

async function readDesignTokens(page) {
  return page.evaluate(() => {
    const get = (selector) => document.querySelector(selector);
    const styles = (el) => (el ? getComputedStyle(el) : null);
    const body = styles(document.body);
    const title = styles(get('.page-title'));
    const subtitle = styles(get('.page-subtitle'));
    const main = styles(get('.app-main'));
    const card = styles(get('.surface-card:not(.dropzone-preview)'));
    const header = get('.app-header');
    const footer = get('.app-footer');

    return {
      bodyBackground: body?.backgroundColor,
      bodyColor: body?.color,
      titleFontSize: title?.fontSize,
      titleColor: title?.color,
      subtitleColor: subtitle?.color,
      mainPaddingTop: main?.paddingTop,
      mainPaddingLeft: main?.paddingLeft,
      mainMaxWidth: main?.maxWidth,
      cardRadius: card?.borderRadius,
      cardBackground: card?.backgroundColor,
      cardBorder: card?.borderTopColor + ' ' + card?.borderTopWidth + ' ' + card?.borderTopStyle,
      headerHeight: header ? styles(header)?.height : null,
      footerBackground: footer ? styles(footer)?.backgroundColor : null,
      legacyStylesheet: Boolean(
        document.querySelector('link[href*="style.css"]')
      ),
    };
  });
}

test.describe('Consistencia visual entre vistas', () => {
  for (const route of ROUTES) {
    test(`${route.slug} comparte shell, paleta y componentes en escritorio`, async ({
      page,
    }) => {
      await page.setViewportSize(DESKTOP);
      const errors = attachErrorCollectors(page);

      await page.goto(route.path, { waitUntil: 'load' });
      await waitForRouteReady(page, route);
      const tokens = await readDesignTokens(page);

      expect(tokens.legacyStylesheet, `${route.path}: no debe cargar style.css legado`).toBe(false);
      expect(tokens.bodyBackground).toBe('rgb(17, 20, 21)');
      expect(tokens.bodyColor).toBe('rgb(226, 226, 228)');
      expect(tokens.titleFontSize).toBe(route.path === '/' ? '64px' : '48px');
      expect(tokens.titleColor).toBe('rgb(226, 226, 228)');
      expect(tokens.subtitleColor).toBe('rgb(221, 193, 174)');
      expect(tokens.cardRadius).toBe('16px');
      expect(tokens.cardBackground).toBe('rgba(31, 34, 35, 0.4)');
      expect(tokens.cardBorder).toBe('rgba(255, 255, 255, 0.08) 1px solid');

      if (route.path === '/') {
        expect(tokens.headerHeight).toBeNull();
      } else {
        expect(tokens.headerHeight).toBe('80px');
        expect(tokens.footerBackground).toBe('rgb(12, 14, 16)');
        expect(tokens.mainPaddingTop).toBe('128px');
        expect(tokens.mainPaddingLeft).toBe('40px');
        expect(tokens.mainMaxWidth).toBe('1600px');
      }

      expectNoErrors(errors, `consistencia escritorio ${route.path}`);
    });

    test(`${route.slug} comparte shell, paleta y componentes en móvil`, async ({
      page,
    }) => {
      await page.setViewportSize(MOBILE);
      const errors = attachErrorCollectors(page);

      await page.goto(route.path, { waitUntil: 'load' });
      await waitForRouteReady(page, route);
      const tokens = await readDesignTokens(page);

      expect(tokens.bodyBackground).toBe('rgb(17, 20, 21)');
      expect(tokens.titleFontSize).toBe(route.path === '/' ? '32px' : '28px');
      expect(tokens.subtitleColor).toBe('rgb(221, 193, 174)');
      expect(tokens.cardRadius).toBe('16px');
      expect(tokens.cardBackground).toBe('rgba(31, 34, 35, 0.4)');
      expect(tokens.cardBorder).toBe('rgba(255, 255, 255, 0.08) 1px solid');

      if (route.path === '/') {
        expect(tokens.headerHeight).toBeNull();
      } else {
        expect(tokens.headerHeight).toBe('64px');
        expect(tokens.mainPaddingTop).toBe('96px');
        expect(tokens.mainPaddingLeft).toBe('16px');
      }

      expectNoErrors(errors, `consistencia móvil ${route.path}`);
    });
  }
});
