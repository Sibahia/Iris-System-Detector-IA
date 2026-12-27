// @ts-check
const { test, expect } = require('@playwright/test');
const {
  ROUTES,
  attachErrorCollectors,
  expectNoErrors,
  waitForRouteReady,
  expectNoHorizontalOverflow,
  expectDecorativeIconsHidden,
  takeEvidence,
} = require('./helpers');
const { BUTTON_COLORS, BUTTON_METRICS } = require('./fixtures');

const ROUTE_BY_SLUG = Object.fromEntries(ROUTES.map((r) => [r.slug, r]));

async function waitForModels(page) {
  await expect(page.locator('#model-select option')).toHaveCount(4, {
    timeout: 10_000,
  });
  await expect(page.locator('[data-model-info-open]')).toBeEnabled();
}

test('modal de modelo: contenido, cambio de modelo, foco y cierre en escritorio y móvil', async ({
  page,
}) => {
  const errors = attachErrorCollectors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/image-analysis', { waitUntil: 'load' });
  await waitForRouteReady(page, ROUTE_BY_SLUG['image-analysis']);
  await waitForModels(page);

  const trigger = page.locator('[data-model-info-open]');
  const dialog = page.locator('#model-info-dialog');
  const closeIcon = dialog.locator('[data-dialog-initial-focus]');

  await expect(page.locator('#model-summary')).toContainText(
    'personas y distintos tipos de armas'
  );
  await expect(trigger).toContainText('Ver detalles del modelo');

  await trigger.click();
  await expect(dialog).toBeVisible();
  await expect(closeIcon).toBeFocused();
  await expect(dialog).toContainText('best.pt');
  await expect(dialog).toContainText('Detección general');
  await expect(dialog).toContainText('Personas');
  await expect(dialog).toContainText('Armas');
  await expect(dialog).toContainText('Arma detectada');
  await expect(dialog).toContainText('Recomendación de uso');
  await expect(dialog).toContainText('Riesgo Alto');
  await expectDecorativeIconsHidden(page, 'modal de modelo');
  await expectNoHorizontalOverflow(page, 'modal de modelo escritorio');
  await takeEvidence(page, 'flow-model-info-desktop.png');

  await closeIcon.click();
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();

  await page.locator('#model-select').selectOption('gun_detector.pt');
  await expect(page.locator('#model-summary')).toContainText('No identifica personas');
  await trigger.click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Detección de armas');
  await expect(dialog).toContainText('No identifica personas');
  await expect(dialog).toContainText('Cuchillo');
  await expect(dialog).toContainText('Arma detectada');
  await expect(dialog).not.toContainText('Aglomeración de personas');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();

  await page.locator('#model-select').selectOption('suspicious.pt');
  await trigger.click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Conductas y roles sospechosos');
  await expect(dialog).toContainText('Asalto');
  await expect(dialog).toContainText('Secuestro');
  await expect(dialog).toContainText('Terrorismo');
  await page.mouse.click(4, 4);
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#model-select').selectOption('best.pt');
  await trigger.click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Detección general');
  await expectNoHorizontalOverflow(page, 'modal de modelo móvil');
  await takeEvidence(page, 'flow-model-info-mobile.png');
  await dialog.locator('button:has-text("Cerrar")').click();
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();

  expectNoErrors(errors, 'modal de modelo imagen');
});

test('modal de modelo disponible en Video y Stream en escritorio y móvil', async ({
  page,
}) => {
  const errors = attachErrorCollectors(page);

  for (const route of ['video-analysis', 'stream-analysis']) {
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      await page.goto(ROUTE_BY_SLUG[route].path, { waitUntil: 'load' });
      await waitForRouteReady(page, ROUTE_BY_SLUG[route]);
      await waitForModels(page);

      const trigger = page.locator('[data-model-info-open]');
      const dialog = page.locator('#model-info-dialog');
      await trigger.click();
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('Detección general');
      await expect(dialog).toContainText('Personas');
      await expectNoHorizontalOverflow(
        page,
        `modal de modelo ${route} ${viewport.width}`
      );
      await dialog.locator('button:has-text("Cerrar")').click();
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    }
  }

  expectNoErrors(errors, 'modal de modelo video y stream');
});

test('modal de modelo funciona con un modelo nuevo descubierto en caliente', async ({
  page,
}) => {
  const errors = attachErrorCollectors(page);

  await page.route('**/models', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.models.push('nuevo.pt');
    data.details['nuevo.pt'] = {
      state: 'ready',
      classes: ['person', 'gun', 'chair'],
      error: null,
      info: {
        model: 'nuevo.pt',
        display_name: 'Modelo nuevo',
        summary: 'Detecta personas, armas y otros objetos.',
        recommended_for: 'Úsalo para probar una ficha generada automáticamente.',
        groups: [
          {
            id: 'person',
            label: 'Personas',
            classes: ['Persona'],
            native_classes: ['person'],
          },
          {
            id: 'weapon',
            label: 'Armas',
            classes: ['Arma de fuego'],
            native_classes: ['gun'],
          },
          {
            id: 'other',
            label: 'Otros',
            classes: ['Silla'],
            native_classes: ['chair'],
          },
        ],
        anomalies: [
          {
            key: 'weapon',
            type: 'ARMA_DETECTADA',
            label: 'Arma detectada',
            risk: 'alto',
          },
        ],
        native_classes: ['person', 'gun', 'chair'],
        state: 'ready',
      },
    };
    await route.fulfill({ response, json: data });
  });

  await page.goto('/image-analysis', { waitUntil: 'load' });
  await expect(page.locator('#model-select option')).toHaveCount(5, {
    timeout: 10_000,
  });
  await page.locator('#model-select').selectOption('nuevo.pt');
  await expect(page.locator('#model-summary')).toContainText(
    'Detecta personas, armas y otros objetos.'
  );

  await page.locator('[data-model-info-open]').click();
  const dialog = page.locator('#model-info-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Modelo nuevo');
  await expect(dialog).toContainText('Personas');
  await expect(dialog).toContainText('Armas');
  await expect(dialog).toContainText('Otros');
  await expect(dialog).toContainText('Silla');
  await expect(dialog).toContainText('Arma detectada');
  await dialog.locator('summary').click();
  await expect(dialog).toContainText('chair');
  await dialog.locator('button:has-text("Cerrar")').click();
  await expect(dialog).toBeHidden();

  expectNoErrors(errors, 'modal de modelo dinámico');
});

test('modal de modelo: disparador 36px, cierre 44/36, iconos con aria-hidden y Cerrar secundario', async ({
  page,
}) => {
  const errors = attachErrorCollectors(page);

  for (const viewport of [
    {
      name: 'escritorio',
      width: 1440,
      height: 900,
      close: BUTTON_METRICS.modalClose.size.desktop,
      radius: BUTTON_METRICS.modalClose.radius.desktop,
      icon: BUTTON_METRICS.modalClose.icon.desktop,
    },
    {
      name: 'móvil',
      width: 390,
      height: 844,
      close: BUTTON_METRICS.modalClose.size.mobile,
      radius: BUTTON_METRICS.modalClose.radius.mobile,
      icon: BUTTON_METRICS.modalClose.icon.mobile,
    },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/image-analysis', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG['image-analysis']);
    await waitForModels(page);

    const trigger = page.locator('[data-model-info-open]');
    const triggerBox = await trigger.evaluate((el) => {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const icon = el.querySelector('.material-symbols-outlined');
      return {
        height: Math.round(rect.height),
        radius: style.borderTopLeftRadius,
        background: style.backgroundColor,
        color: style.color,
        iconHidden: icon ? icon.getAttribute('aria-hidden') : null,
        iconFontSize: icon ? getComputedStyle(icon).fontSize : null,
      };
    });
    expect(triggerBox, `${viewport.name}: disparador ghost`).toEqual({
      height: BUTTON_METRICS.modelTrigger.height,
      radius: `${BUTTON_METRICS.modelTrigger.radius}px`,
      background: BUTTON_COLORS.transparent,
      color: BUTTON_COLORS.primary,
      iconHidden: 'true',
      iconFontSize: `${BUTTON_METRICS.modelTrigger.icon}px`,
    });

    await trigger.click();
    const dialog = page.locator('#model-info-dialog');
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate((el) => el.tagName), 'diálogo nativo').toBe('DIALOG');
    expect(await dialog.evaluate((el) => el.open), 'dialog.open').toBe(true);

    const close = dialog.locator('.modal-close');
    const closeBox = await close.evaluate((el) => {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const icon = el.querySelector('.material-symbols-outlined');
      return {
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        radius: style.borderTopLeftRadius,
        background: style.backgroundColor,
        iconHidden: icon ? icon.getAttribute('aria-hidden') : null,
        iconFontSize: icon ? getComputedStyle(icon).fontSize : null,
      };
    });
    expect(closeBox, `${viewport.name}: cierre ${viewport.close}×${viewport.close}`).toEqual({
      width: viewport.close,
      height: viewport.close,
      radius: `${viewport.radius}px`,
      background: BUTTON_COLORS.transparent,
      iconHidden: 'true',
      iconFontSize: `${viewport.icon}px`,
    });
    await expect(close).toHaveAttribute('aria-label', 'Cerrar detalles del modelo');

    const footerClose = dialog
      .locator('.modal-dialog__footer button')
      .filter({ hasText: 'Cerrar' });
    await expect(footerClose).toHaveCount(1);
    await expect(footerClose).toHaveClass(/btn-secondary btn-sm/);
    await expect(footerClose).not.toHaveClass(/btn-primary/);
    const footerStyle = await footerClose.evaluate((el) => {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return {
        height: Math.round(rect.height),
        radius: style.borderTopLeftRadius,
        background: style.backgroundColor,
        border: style.borderTopColor,
      };
    });
    expect(footerStyle, `${viewport.name}: Cerrar secundario`).toEqual({
      height: BUTTON_METRICS.height.small,
      radius: `${BUTTON_METRICS.radius.small}px`,
      background: BUTTON_COLORS.secondaryBg,
      border: BUTTON_COLORS.secondaryBorder,
    });

    await footerClose.click();
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  }

  expectNoErrors(errors, 'geometría y semántica del modal de modelo');
});

test('el selector y el modal degradan con mensaje claro si /models falla', async ({
  page,
}) => {
  await page.route('**/models', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ detail: 'no disponible' }),
    })
  );

  await page.goto('/image-analysis', { waitUntil: 'load' });
  const select = page.locator('#model-select');
  await expect(select).toBeDisabled();
  await expect(select).toContainText('No se pudieron cargar los modelos');
  await expect(page.locator('#model-summary')).toContainText(
    'No se pudo consultar la lista de modelos'
  );
  await expect(page.locator('[data-model-info-open]')).toBeDisabled();
});
