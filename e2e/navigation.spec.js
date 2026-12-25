// @ts-check
const { test, expect } = require('@playwright/test');
const {
  ROUTES,
  attachErrorCollectors,
  expectNoErrors,
  waitForRouteReady,
} = require('./helpers');

test.describe('Navegación y carga de vistas', () => {
  for (const route of ROUTES) {
    test(`vista ${route.slug} carga sin errores`, async ({ page }) => {
      const errors = attachErrorCollectors(page);

      const response = await page.goto(route.path, { waitUntil: 'load' });
      expect(response && response.status(), `GET ${route.path}`).toBe(200);
      await waitForRouteReady(page, route);

      await expect(page).toHaveTitle(/.+/);

      const headerLinks = page.locator('header a[href="/"]');
      if (route.path !== '/' && (await headerLinks.count()) > 0) {
        await expect(headerLinks.first()).toBeVisible();
      }

      expectNoErrors(errors, route.path);
    });
  }

  test('el enlace Inicio vuelve al panel principal', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    await page.goto('/image-analysis', { waitUntil: 'load' });
    await page.locator('header a[href="/"]').first().click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('body')).toContainText('Selecciona una opción');
    expectNoErrors(errors, 'navegación a Inicio');
  });
});
