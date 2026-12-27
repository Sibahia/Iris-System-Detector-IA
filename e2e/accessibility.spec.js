// @ts-check
const { test, expect } = require('@playwright/test');
const {
  ROUTES,
  attachErrorCollectors,
  expectNoErrors,
  waitForRouteReady,
  focusWithKeyboard,
  readActiveFocus,
  expectVisibleFocus,
} = require('./helpers');

const MIN_TOUCH_TARGET = 24;

test.describe('Accesibilidad básica', () => {
  for (const route of ROUTES) {
    test(`${route.slug} tiene controles con nombre accesible y foco`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      const errors = attachErrorCollectors(page);

      await page.goto(route.path, { waitUntil: 'load' });
      await waitForRouteReady(page, route);

      const result = await page.evaluate(({ minTouch }) => {
        const missingNames = [];
        const smallTargets = [];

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

        const accessibleName = (el) => {
          const ariaLabel = (el.getAttribute('aria-label') || '').trim();
          if (ariaLabel) return ariaLabel;
          const labelledBy = (el.getAttribute('aria-labelledby') || '').trim();
          if (labelledBy) {
            const text = labelledBy
              .split(/\s+/)
              .map((id) => document.getElementById(id)?.textContent || '')
              .join(' ')
              .trim();
            if (text) return text;
          }
          if (el.id) {
            const label = document.querySelector(
              `label[for="${CSS.escape(el.id)}"]`
            );
            if (label && label.textContent.trim()) return label.textContent.trim();
          }
          if (el.labels && el.labels.length) {
            const text = Array.from(el.labels)
              .map((label) => label.textContent.trim())
              .join(' ')
              .trim();
            if (text) return text;
          }
          if (el.tagName === 'INPUT' && ['submit', 'button', 'reset'].includes(el.type)) {
            return (el.value || '').trim();
          }
          const text = (el.innerText || '').trim();
          if (text && !/^[a-z0-9_]+$/i.test(text)) return text;
          const imgAlt = el.querySelector('img[alt]')?.getAttribute('alt')?.trim();
          if (imgAlt) return imgAlt;
          const title = (el.getAttribute('title') || '').trim();
          if (title) return title;
          if (el.tagName === 'INPUT' && el.placeholder) return el.placeholder.trim();
          return text;
        };

        const controls = document.querySelectorAll(
          'a[href], button, input:not([type="hidden"]), select, textarea'
        );
        for (const el of controls) {
          if (!isVisible(el)) continue;
          const name = accessibleName(el);
          if (!name) {
            missingNames.push({
              tag: el.tagName.toLowerCase(),
              id: el.id || '',
              type: el.getAttribute('type') || '',
            });
          }

          const tag = el.tagName.toLowerCase();
          if (
            ['button', 'a', 'select'].includes(tag) &&
            !(tag === 'input' && el.type === 'range')
          ) {
            if (tag !== 'a' || el.getAttribute('role') === 'button') {
              const rect = el.getBoundingClientRect();
              if (
                rect.height < minTouch ||
                rect.width < minTouch
              ) {
                smallTargets.push({
                  tag,
                  id: el.id || '',
                  text: (el.innerText || '').trim().slice(0, 30),
                  width: Math.round(rect.width),
                  height: Math.round(rect.height),
                });
              }
            }
          }
        }

        const headings = Array.from(
          document.querySelectorAll('h1, h2, h3, h4, h5, h6')
        )
          .map((heading) => ({
            level: Number(heading.tagName.slice(1)),
            text: (heading.textContent || '').trim().slice(0, 50),
          }))
          .filter((heading) => heading.text);
        const h1Count = headings.filter((heading) => heading.level === 1).length;
        const headingSkips = [];
        let previousLevel = 0;
        headings.forEach((heading) => {
          if (previousLevel && heading.level > previousLevel + 1) {
            headingSkips.push({ from: previousLevel, to: heading.level, text: heading.text });
          }
          previousLevel = heading.level;
        });

        const iconsMissingAriaHidden = Array.from(
          document.querySelectorAll('.material-symbols-outlined, svg.icon')
        )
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

        const legacyDialogs = Array.from(
          document.querySelectorAll('[role="dialog"]:not(dialog)')
        ).length;

        // Controles interactivos anidados (HTML inválido y focos ambiguos).
        const nestedInteractive = Array.from(
          document.querySelectorAll(
            'a[href] a[href], a[href] button, a[href] input, a[href] select, a[href] textarea, ' +
              'button a[href], button button, button input, button select, button textarea, ' +
              'a[href] [role="button"], button [role="button"]'
          )
        ).map((el) => {
          const parent = el.parentElement;
          return {
            child: el.tagName.toLowerCase(),
            parent: parent ? parent.tagName.toLowerCase() : '',
          };
        });

        return {
          missingNames,
          smallTargets,
          h1Count,
          headingSkips,
          iconsMissingAriaHidden,
          legacyDialogs,
          nestedInteractive,
        };
      }, { minTouch: MIN_TOUCH_TARGET });

      expect(
        result.missingNames,
        `${route.path}: controles sin nombre accesible: ${JSON.stringify(result.missingNames)}`
      ).toEqual([]);
      expect(
        result.smallTargets,
        `${route.path}: objetivos táctiles < ${MIN_TOUCH_TARGET}px: ${JSON.stringify(result.smallTargets)}`
      ).toEqual([]);
      expect(result.h1Count, `${route.path}: debe haber un único h1`).toBe(1);
      expect(
        result.headingSkips,
        `${route.path}: jerarquía de encabezados con saltos: ${JSON.stringify(result.headingSkips)}`
      ).toEqual([]);
      expect(
        result.iconsMissingAriaHidden,
        `${route.path}: iconos decorativos sin aria-hidden: ${JSON.stringify(result.iconsMissingAriaHidden)}`
      ).toEqual([]);
      expect(
        result.legacyDialogs,
        `${route.path}: quedan modales sin <dialog> nativo`
      ).toBe(0);
      expect(
        result.nestedInteractive,
        `${route.path}: controles interactivos anidados: ${JSON.stringify(result.nestedInteractive)}`
      ).toEqual([]);

      await page.keyboard.press('Tab');
      const focused = await page.evaluate(
        () => document.activeElement && document.activeElement.tagName
      );
      expect(focused).not.toBe('BODY');

      expectNoErrors(errors, `a11y ${route.path}`);
    });
  }

  test('las zonas de carga de imagen y video son controles enfocables con foco visible', async ({
    page,
  }) => {
    for (const [routePath, selector] of [
      ['/image-analysis', '#dropzone-zone'],
      ['/video-analysis', '#video-dropzone'],
    ]) {
      await page.goto(routePath, { waitUntil: 'load' });
      const zone = page.locator(selector);
      await expect(zone).toBeVisible();
      expect(await zone.evaluate((el) => el.tagName)).toBe('BUTTON');
      await zone.focus();
      await expect(zone).toBeFocused();

      // El foco por teclado debe mostrar el anillo naranja compartido.
      await focusWithKeyboard(page, selector);
      const focus = await readActiveFocus(page);
      expectVisibleFocus(focus, `${selector} (${routePath})`);
    }
  });

  test('checkbox y range muestran el foco visible naranja', async ({ page }) => {
    await page.goto('/terminal-logs', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTES.find((r) => r.slug === 'terminal-logs'));
    await focusWithKeyboard(page, '#auto-refresh');
    const checkboxFocus = await readActiveFocus(page);
    expectVisibleFocus(checkboxFocus, 'checkbox de actualización automática');
    expect(checkboxFocus.boxShadow).toBe('none');

    await page.goto('/image-analysis', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTES.find((r) => r.slug === 'image-analysis'));
    await focusWithKeyboard(page, '#confidence-slider');
    const rangeFocus = await readActiveFocus(page);
    expectVisibleFocus(rangeFocus, 'slider de confianza');
    expect(rangeFocus.boxShadow).toBe('none');
  });

  test('las tablas de historial y logs tienen caption y encabezados con scope', async ({
    page,
  }) => {
    for (const routePath of ['/logs', '/terminal-logs']) {
      await page.goto(routePath, { waitUntil: 'load' });
      const table = page.locator('main table').first();
      await expect(table.locator('caption')).toHaveCount(1);
      const headers = table.locator('thead th');
      const count = await headers.count();
      expect(count).toBeGreaterThan(0);
      for (let index = 0; index < count; index += 1) {
        expect(await headers.nth(index).getAttribute('scope')).toBe('col');
      }
    }
  });
});
