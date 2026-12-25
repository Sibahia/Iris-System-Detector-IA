// @ts-check
const { test, expect } = require('@playwright/test');
const { ROUTES, attachErrorCollectors, expectNoErrors, waitForRouteReady } = require('./helpers');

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
        return { missingNames, smallTargets };
      }, { minTouch: MIN_TOUCH_TARGET });

      expect(
        result.missingNames,
        `${route.path}: controles sin nombre accesible: ${JSON.stringify(result.missingNames)}`
      ).toEqual([]);
      expect(
        result.smallTargets,
        `${route.path}: objetivos táctiles < ${MIN_TOUCH_TARGET}px: ${JSON.stringify(result.smallTargets)}`
      ).toEqual([]);

      await page.keyboard.press('Tab');
      const focused = await page.evaluate(
        () => document.activeElement && document.activeElement.tagName
      );
      expect(focused).not.toBe('BODY');

      expectNoErrors(errors, `a11y ${route.path}`);
    });
  }
});
