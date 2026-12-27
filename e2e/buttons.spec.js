// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const {
  ROUTES,
  DESKTOP_VIEWPORT,
  MOBILE_VIEWPORT,
  SAMPLE_IMAGE_BUFFER,
  SAMPLE_IMAGE_DATA_URI,
  EVIDENCE_DIR,
  attachErrorCollectors,
  expectNoErrors,
  waitForRouteReady,
  expectNoHorizontalOverflow,
  takeEvidence,
  focusWithKeyboard,
  readActiveFocus,
  expectVisibleFocus,
} = require('./helpers');
const {
  BUTTON_COLORS,
  BUTTON_METRICS,
  contrastRatio,
} = require('./fixtures');

const ROUTE_BY_SLUG = Object.fromEntries(ROUTES.map((r) => [r.slug, r]));

const VIEWPORTS = [
  {
    ...DESKTOP_VIEWPORT,
    name: 'escritorio',
    file: 'desktop',
    desktop: true,
  },
  {
    ...MOBILE_VIEWPORT,
    name: 'móvil',
    file: 'mobile',
    desktop: false,
  },
];

// En modo visible (slowMo 150 ms) cada acción de Playwright añade latencia; se
// amplían los retardos simulados para observar los estados de carga con calma.
const PACING = process.env.PW_HEADLESS === '1' ? 1 : 3;
const wait = (ms) =>
  new Promise((resolve) => setTimeout(resolve, Math.round(ms * PACING)));

function createGate() {
  let release;
  const promise = new Promise((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

const IMAGE_RESULT = {
  is_anomaly: false,
  risk_level: 'normal',
  risk_percentage: 11,
  persons_count: 2,
  weapons_count: 0,
  objects_count: 1,
  processing_time_ms: 123,
  model_used: 'best.pt',
  class_groups: {
    persons: { count: 2, detected_natives: { person: 2 } },
    weapons: { count: 0 },
    objects: { count: 1, detected_natives: { chair: 1 } },
  },
  class_counts: { person: 2, chair: 1 },
  annotated_image_url: SAMPLE_IMAGE_DATA_URI,
};

const HISTORY_ITEMS = [
  {
    id: 1,
    record_type: 'video',
    filename: 'video_prueba.mp4',
    upload_time: '2026-12-25T10:00:00Z',
    frame_count: 30,
    threshold_used: 3,
    model_used: 'best.pt',
    anomaly_count: 1,
    risk_level: 'medio',
    risk_percentage: 30,
  },
  {
    id: 2,
    record_type: 'image',
    filename: 'imagen_prueba.png',
    upload_time: '2026-12-25T11:00:00Z',
    threshold_used: 5,
    model_used: 'best.pt',
    anomaly_count: 0,
    risk_level: 'normal',
    risk_percentage: 5,
  },
];

const RECORD_DETAIL = {
  class_groups: {
    persons: { count: 4, detected_natives: { person: 4 } },
    weapons: { count: 1, detected_natives: { knife: 1 } },
  },
  class_counts: { person: 4, knife: 1 },
  model_classes: ['person', 'weapon', 'knife'],
};

async function capture(page, filename, locator) {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  const target = path.join(EVIDENCE_DIR, filename);
  if (locator) {
    await locator.screenshot({ path: target });
  } else {
    await page.screenshot({ path: target, fullPage: true });
  }
  return target;
}

async function readStyle(locator, props) {
  return locator.evaluate((el, list) => {
    const style = getComputedStyle(el);
    const out = {};
    list.forEach((prop) => {
      out[prop] = style[prop];
    });
    return out;
  }, props);
}

/**
 * Espera a que un conjunto de propiedades computadas alcance el valor esperado
 * (tolera transiciones CSS de 180 ms) y devuelve el estado final.
 */
async function expectStyle(locator, expected, message) {
  const props = Object.keys(expected);
  await expect
    .poll(() => readStyle(locator, props), { message, timeout: 2500 })
    .toEqual(expected);
  return readStyle(locator, props);
}

async function readButtonState(locator) {
  return locator.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const spinner = el.querySelector('.spinner');
    return {
      width: rect.width,
      height: rect.height,
      disabled: el.disabled,
      ariaBusy: el.getAttribute('aria-busy'),
      text: (el.innerText || '').trim(),
      minWidth: el.style.minWidth,
      hasSpinner: Boolean(spinner),
      spinnerHidden: spinner ? spinner.getAttribute('aria-hidden') : null,
      iconsHidden: Array.from(
        el.querySelectorAll('.material-symbols-outlined, svg.icon')
      ).every((icon) => icon.getAttribute('aria-hidden') === 'true'),
      classes: el.className,
    };
  });
}

async function mockHistory(page) {
  await page.route('**/combined-history*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(HISTORY_ITEMS),
    })
  );
}

async function mockRecordDetail(page) {
  await page.route('**/record-detail/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(RECORD_DETAIL),
    })
  );
}

async function mockLiveAux(page) {
  await page.route('**/live/status/main', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        fps: 15,
        person_count: 3,
        vehicle_count: 1,
        model_name: 'best.pt',
        class_counts: { person: 3, car: 1 },
        is_anomaly: false,
      }),
    })
  );
  await page.route('**/live/feed/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: SAMPLE_IMAGE_BUFFER,
    })
  );
}

async function collectButtonGeometry(page, { desktop }) {
  return page.evaluate(({ desktop, metrics }) => {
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

    const describe = (el) => {
      if (el.id) return `#${el.id}`;
      const text = (el.getAttribute('aria-label') || el.innerText || '')
        .trim()
        .slice(0, 24);
      return `${el.tagName.toLowerCase()}${text ? ` "${text}"` : ''}`;
    };

    const issues = [];

    const buttonSelector = [
      '.btn-primary',
      '.btn-secondary',
      '.btn-ghost',
      '.btn-danger',
      '.btn-danger-soft',
      '.btn-toggle',
      '.btn-icon',
      '.app-header-action',
      '.model-info-trigger',
      '.modal-close',
    ].join(', ');

    let buttonCount = 0;
    for (const el of document.querySelectorAll(buttonSelector)) {
      if (!isVisible(el)) continue;
      buttonCount += 1;
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const name = describe(el);
      const isSmall = el.classList.contains('btn-sm');
      const isTrigger = el.classList.contains('model-info-trigger');
      const isHeader = el.classList.contains('app-header-action');
      const isModalClose = el.classList.contains('modal-close');
      const isIconOnly = el.classList.contains('btn-icon');

      const variant = desktop ? 'desktop' : 'mobile';
      let expectedHeight = metrics.height.base;
      let expectedRadius = metrics.radius.base;
      if (isSmall) {
        expectedHeight = metrics.height.small;
        expectedRadius = metrics.radius.small;
      }
      if (isTrigger) {
        expectedHeight = metrics.modelTrigger.height;
        expectedRadius = metrics.modelTrigger.radius;
      }
      if (isHeader) {
        expectedHeight = metrics.headerAction.height[variant];
        expectedRadius = metrics.headerAction.radius;
      }
      if (isModalClose) {
        expectedHeight = metrics.modalClose.size[variant];
        expectedRadius = metrics.modalClose.radius[variant];
      }

      const height = Math.round(rect.height);
      if (Math.abs(height - expectedHeight) > 0.5) {
        issues.push(`${name}: alto ${height}px (esperado ${expectedHeight}px)`);
      }
      if (style.borderTopLeftRadius !== `${expectedRadius}px`) {
        issues.push(
          `${name}: radio ${style.borderTopLeftRadius} (esperado ${expectedRadius}px)`
        );
      }
      if (isIconOnly && Math.abs(Math.round(rect.width) - height) > 0.5) {
        issues.push(
          `${name}: .btn-icon no es cuadrado (${Math.round(rect.width)}×${height})`
        );
      }

      for (const icon of el.querySelectorAll(
        '.material-symbols-outlined, svg.icon'
      )) {
        if (icon.getAttribute('aria-hidden') !== 'true') {
          issues.push(`${name}: icono sin aria-hidden="true"`);
        }
        const iconStyle = getComputedStyle(icon);
        if (icon.tagName.toLowerCase() === 'svg') {
          let expectedIcon = metrics.icon.base;
          if (isSmall || isTrigger) expectedIcon = metrics.icon.small;
          if (isModalClose) expectedIcon = metrics.modalClose.icon[variant];
          if (isHeader) expectedIcon = metrics.headerAction.icon[variant];
          const iconRect = icon.getBoundingClientRect();
          if (
            Math.round(iconRect.width) !== expectedIcon ||
            Math.round(iconRect.height) !== expectedIcon
          ) {
            issues.push(
              `${name}: icono SVG ${Math.round(iconRect.width)}×${Math.round(iconRect.height)} (esperado ${expectedIcon}px)`
            );
          }
        } else {
          let expectedIcon = metrics.icon.base;
          if (isSmall || isTrigger) expectedIcon = metrics.icon.small;
          if (isModalClose) expectedIcon = metrics.modalClose.icon[variant];
          if (iconStyle.fontSize !== `${expectedIcon}px`) {
            issues.push(
              `${name}: icono Material ${iconStyle.fontSize} (esperado ${expectedIcon}px)`
            );
          }
        }
      }
    }

    // Ningún botón/enlace visible debe usar radio pill 9999px.
    const pill = [];
    for (const el of document.querySelectorAll('button, a, [role="button"]')) {
      if (!isVisible(el)) continue;
      if (getComputedStyle(el).borderTopLeftRadius === '9999px') {
        pill.push(describe(el));
      }
    }

    // Inputs, selects y textareas visibles: 44px de alto y radio 10px.
    const controlIssues = [];
    for (const el of document.querySelectorAll(
      'input.input-field, select.input-field, textarea.input-field'
    )) {
      if (!isVisible(el)) continue;
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const name = describe(el);
      if (Math.abs(Math.round(rect.height) - metrics.height.control) > 0.5) {
        controlIssues.push(
          `${name}: alto ${Math.round(rect.height)}px (esperado ${metrics.height.control}px)`
        );
      }
      if (style.borderTopLeftRadius !== `${metrics.radius.base}px`) {
        controlIssues.push(
          `${name}: radio ${style.borderTopLeftRadius} (esperado ${metrics.radius.base}px)`
        );
      }
    }

    // Zonas de carga: radio unificado de 16px (sin números mágicos).
    const dropzoneIssues = [];
    for (const el of document.querySelectorAll('#dropzone-zone, #video-dropzone')) {
      if (!isVisible(el)) continue;
      const style = getComputedStyle(el);
      if (style.borderTopLeftRadius !== `${metrics.dropzone.radius}px`) {
        dropzoneIssues.push(
          `${describe(el)}: radio ${style.borderTopLeftRadius} (esperado ${metrics.dropzone.radius}px)`
        );
      }
    }

    let header = null;
    const headerEl = document.querySelector('.app-header');
    const action = document.querySelector('.app-header-action');
    if (headerEl && action && isVisible(action)) {
      const headerRect = headerEl.getBoundingClientRect();
      const actionRect = action.getBoundingClientRect();
      const headerStyle = getComputedStyle(headerEl);
      header = {
        centerDiff: Math.abs(
          (actionRect.top + actionRect.bottom) / 2 -
            (headerRect.top + headerRect.bottom) / 2
        ),
        rightInset: headerRect.right - actionRect.right,
        paddingRight: Number.parseFloat(headerStyle.paddingRight) || 0,
      };
    }

    return { issues, pill, controlIssues, dropzoneIssues, header, buttonCount };
  }, { desktop, metrics: BUTTON_METRICS });
}

test.describe('Contrato de botones y controles', () => {
  for (const route of ROUTES) {
    for (const viewport of VIEWPORTS) {
      test(`[${viewport.name}] ${route.slug}: 8 vistas sin errores, overflow, geometría e iconos de botón`, async ({
        page,
      }) => {
        await page.setViewportSize({
          width: viewport.width,
          height: viewport.height,
        });
        const errors = attachErrorCollectors(page);

        await page.goto(route.path, { waitUntil: 'load' });
        await waitForRouteReady(page, route);
        await expectNoHorizontalOverflow(page, `${route.path} ${viewport.name}`);

        if (route.path === '/image-analysis') {
          await expect(
            page.locator('#dropzone-text'),
            'copy del dropzone de imagen'
          ).toContainText('seleccionar');
        }
        if (route.path === '/video-analysis') {
          await expect(
            page.locator('#fileName'),
            'copy del dropzone de video'
          ).toContainText('seleccionar');
        }

        const result = await collectButtonGeometry(page, {
          desktop: viewport.desktop,
        });
        expect(
          result.issues,
          `${route.path} ${viewport.name}: incidencias de botones`
        ).toEqual([]);
        expect(
          result.pill,
          `${route.path} ${viewport.name}: botones con radio pill`
        ).toEqual([]);
        expect(
          result.controlIssues,
          `${route.path} ${viewport.name}: incidencias de inputs/selects`
        ).toEqual([]);
        expect(
          result.dropzoneIssues,
          `${route.path} ${viewport.name}: radio de dropzones`
        ).toEqual([]);

        if (route.path === '/') {
          expect(result.header, 'la portada no usa cabecera compartida').toBeNull();
        } else {
          expect(
            result.header,
            `${route.path}: cabecera con acción Inicio`
          ).not.toBeNull();
          expect(
            Math.abs(result.header.centerDiff),
            `${route.path}: acción centrada verticalmente en la cabecera`
          ).toBeLessThanOrEqual(1);
          expect(
            Math.abs(result.header.rightInset - result.header.paddingRight),
            `${route.path}: acción alineada al padding derecho de la cabecera`
          ).toBeLessThanOrEqual(1);
        }

        expectNoErrors(errors, `${route.path} ${viewport.name}`);
      });
    }
  }

  test('variantes de color: primary, secondary, ghost, danger, danger-soft y Cerrar secundario', async ({
    page,
  }) => {
    await mockHistory(page);
    await mockLiveAux(page);
    await page.route('**/live/start', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true }),
      })
    );
    await page.route('**/live/stop', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true }),
      })
    );

    for (const viewport of VIEWPORTS) {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });

      // Primary: naranja con texto #111415 y contraste alto.
      await page.goto('/image-analysis', { waitUntil: 'load' });
      await waitForRouteReady(page, ROUTE_BY_SLUG['image-analysis']);
      await page.mouse.move(0, 0);
      const analyze = page.locator('#analyze-btn');
      const primary = await readStyle(analyze, ['backgroundColor', 'color']);
      expect(primary.backgroundColor, `${viewport.name}: primary bg`).toBe(
        BUTTON_COLORS.primary
      );
      expect(primary.color, `${viewport.name}: primary fg`).toBe(
        BUTTON_COLORS.onPrimary
      );
      expect(
        contrastRatio(primary.color, primary.backgroundColor),
        `${viewport.name}: contraste primary`
      ).toBeGreaterThanOrEqual(7);
      await analyze.hover();
      await expect
        .poll(() => analyze.evaluate((el) => getComputedStyle(el).backgroundColor))
        .toBe(BUTTON_COLORS.primaryHover);
      await page.mouse.move(0, 0);

      // Modal de modelo: ghost transparente (trigger y cierre) y Cerrar secundario.
      const trigger = page.locator('[data-model-info-open]');
      await expect(trigger).toBeEnabled();
      await expect
        .poll(() => trigger.evaluate((el) => getComputedStyle(el).backgroundColor))
        .toBe(BUTTON_COLORS.transparent);
      await trigger.hover();
      await expect
        .poll(() => trigger.evaluate((el) => getComputedStyle(el).backgroundColor))
        .toBe(BUTTON_COLORS.ghostHover);
      await trigger.click();
      const dialog = page.locator('#model-info-dialog');
      await expect(dialog).toBeVisible();
      await page.mouse.move(0, 0);
      if (viewport.desktop) {
        await capture(page, 'buttons-states-modal-info-desktop.png');
      }
      const close = dialog.locator('.modal-close');
      await expectStyle(
        close,
        {
          backgroundColor: BUTTON_COLORS.transparent,
          borderTopColor: BUTTON_COLORS.transparent,
          color: BUTTON_COLORS.ghostMutedFg,
        },
        `${viewport.name}: modal-close ghost transparente`
      );
      await close.hover();
      await expectStyle(
        close,
        {
          backgroundColor: BUTTON_COLORS.ghostHover,
          color: BUTTON_COLORS.onSurface,
        },
        `${viewport.name}: modal-close ghost hover`
      );

      const footerClose = dialog
        .locator('.modal-dialog__footer button')
        .filter({ hasText: 'Cerrar' });
      await expect(footerClose).toHaveClass(/btn-secondary/);
      await expect(footerClose).not.toHaveClass(/btn-primary/);
      await expectStyle(
        footerClose,
        {
          backgroundColor: BUTTON_COLORS.secondaryBg,
          borderTopColor: BUTTON_COLORS.secondaryBorder,
        },
        `${viewport.name}: Cerrar es secondary`
      );
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();

      // Secondary: fondo/borde visibles (≠ transparente) y hover distinto.
      await page.goto('/logs', { waitUntil: 'load' });
      await waitForRouteReady(page, ROUTE_BY_SLUG.logs);
      await expect(page.locator('#history-body')).toContainText('video_prueba.mp4');
      await page.mouse.move(0, 0);
      const secondary = page.locator('#clear-filters-btn');
      const secondaryBase = await expectStyle(
        secondary,
        {
          backgroundColor: BUTTON_COLORS.secondaryBg,
          borderTopColor: BUTTON_COLORS.secondaryBorder,
          color: BUTTON_COLORS.onSurface,
        },
        `${viewport.name}: secondary base`
      );
      expect(secondaryBase.backgroundColor).not.toBe(BUTTON_COLORS.transparent);
      await secondary.hover();
      await expectStyle(
        secondary,
        {
          backgroundColor: BUTTON_COLORS.secondaryHoverBg,
          borderTopColor: BUTTON_COLORS.secondaryHoverBorder,
          color: BUTTON_COLORS.onSurface,
        },
        `${viewport.name}: secondary hover`
      );
      expect(secondaryBase.backgroundColor).not.toBe(BUTTON_COLORS.secondaryHoverBg);
      if (viewport.desktop) {
        await capture(page, 'buttons-states-hover-secondary-desktop.png');
      }
      await page.mouse.move(0, 0);

      // Danger-soft: tokens de fondo, borde y texto + hover más intenso.
      const dangerSoft = page.locator('#history-body [title="Eliminar"]').first();
      await expectStyle(
        dangerSoft,
        {
          backgroundColor: BUTTON_COLORS.dangerSoftBg,
          borderTopColor: BUTTON_COLORS.dangerSoftBorder,
          color: BUTTON_COLORS.dangerSoftFg,
        },
        `${viewport.name}: danger-soft base`
      );
      await dangerSoft.hover();
      await expectStyle(
        dangerSoft,
        {
          backgroundColor: BUTTON_COLORS.dangerSoftHoverBg,
          borderTopColor: BUTTON_COLORS.dangerSoftHoverBorder,
          color: BUTTON_COLORS.dangerSoftFg,
        },
        `${viewport.name}: danger-soft hover`
      );
      await page.mouse.move(0, 0);

      // Danger: rojo con blanco y hover #b91c1c con contraste ≥ 4.5.
      await page.goto('/live', { waitUntil: 'load' });
      await waitForRouteReady(page, ROUTE_BY_SLUG.live);
      await page.locator('#startBtn').click();
      const stopBtn = page.locator('#stopBtn');
      await expect(stopBtn).toBeVisible();
      await page.mouse.move(0, 0);
      const dangerBase = await expectStyle(
        stopBtn,
        {
          backgroundColor: BUTTON_COLORS.danger,
          color: BUTTON_COLORS.white,
        },
        `${viewport.name}: danger base`
      );
      expect(
        contrastRatio(dangerBase.color, dangerBase.backgroundColor),
        `${viewport.name}: contraste danger base`
      ).toBeGreaterThanOrEqual(4.5);
      await stopBtn.hover();
      await expectStyle(
        stopBtn,
        {
          backgroundColor: BUTTON_COLORS.dangerHover,
          color: BUTTON_COLORS.white,
        },
        `${viewport.name}: danger hover`
      );
      expect(
        contrastRatio(BUTTON_COLORS.white, BUTTON_COLORS.dangerHover),
        `${viewport.name}: contraste danger hover`
      ).toBeGreaterThanOrEqual(4.5);
      if (viewport.desktop) {
        await capture(page, 'buttons-states-hover-danger-desktop.png');
      }
      await page.locator('#stopBtn').click();
      await expect(page.locator('#startBtn')).toBeVisible();
    }
  });

  test('estados disabled: hover y active no cambian fondo ni transform', async ({
    page,
  }) => {
    await mockHistory(page);

    for (const viewport of VIEWPORTS) {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });

      // Primario: se fuerza disabled sobre un botón real y se simula hover/active.
      await page.goto('/image-analysis', { waitUntil: 'load' });
      await waitForRouteReady(page, ROUTE_BY_SLUG['image-analysis']);
      const primary = page.locator('#analyze-btn');
      await page.mouse.move(0, 0);
      const base = await readStyle(primary, ['backgroundColor', 'transform']);
      expect(base.transform).toBe('none');
      await primary.evaluate((el) => {
        el.disabled = true;
      });
      await primary.scrollIntoViewIfNeeded();
      const box = await primary.boundingBox();
      expect(box).not.toBeNull();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(260);
      const hovered = await readStyle(primary, ['backgroundColor', 'transform']);
      expect(
        hovered.backgroundColor,
        `${viewport.name}: primary disabled hover mantiene fondo`
      ).toBe(base.backgroundColor);
      expect(
        hovered.transform,
        `${viewport.name}: primary disabled hover sin escala`
      ).toBe('none');
      await page.mouse.down();
      await page.waitForTimeout(220);
      const active = await readStyle(primary, ['backgroundColor', 'transform']);
      expect(
        active.backgroundColor,
        `${viewport.name}: primary disabled active mantiene fondo`
      ).toBe(base.backgroundColor);
      expect(active.transform, `${viewport.name}: primary disabled active sin escala`).toBe(
        'none'
      );
      await page.mouse.up();
      await page.mouse.move(0, 0);
      await primary.evaluate((el) => {
        el.disabled = false;
      });

      // Con el botón habilitado, :active sí aplica scale(0.98).
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(240);
      const enabledActive = await readStyle(primary, ['transform']);
      await page.mouse.up();
      expect(enabledActive.transform, 'primary habilitado :active').toContain('0.98');
      await page.mouse.move(0, 0);

      // Secundario: #prev-page está deshabilitado de forma nativa (una sola página).
      await page.goto('/logs', { waitUntil: 'load' });
      await waitForRouteReady(page, ROUTE_BY_SLUG.logs);
      await expect(page.locator('#history-body')).toContainText('video_prueba.mp4');
      const prev = page.locator('#prev-page');
      await expect(prev).toBeDisabled();
      await page.mouse.move(0, 0);
      const secondaryBase = await readStyle(prev, [
        'backgroundColor',
        'borderTopColor',
        'transform',
      ]);
      expect(secondaryBase.transform).toBe('none');
      await prev.scrollIntoViewIfNeeded();
      const prevBox = await prev.boundingBox();
      expect(prevBox).not.toBeNull();
      await page.mouse.move(prevBox.x + prevBox.width / 2, prevBox.y + prevBox.height / 2);
      await page.waitForTimeout(260);
      const secondaryHover = await readStyle(prev, [
        'backgroundColor',
        'borderTopColor',
        'transform',
      ]);
      expect(secondaryHover, `${viewport.name}: secondary disabled hover`).toEqual(
        secondaryBase
      );
      await page.mouse.down();
      await page.waitForTimeout(220);
      const secondaryActive = await readStyle(prev, [
        'backgroundColor',
        'borderTopColor',
        'transform',
      ]);
      expect(secondaryActive, `${viewport.name}: secondary disabled active`).toEqual(
        secondaryBase
      );
      await page.mouse.up();
      if (viewport.desktop) {
        await capture(page, 'buttons-states-disabled-secondary-desktop.png', prev);
      }
      await page.mouse.move(0, 0);
    }
  });

  test('foco visible de botones; checkbox/range y inputs sin doble anillo', async ({
    page,
  }) => {
    for (const viewport of VIEWPORTS) {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });

      // Imagen: botón primario, disparador de modelo, range y modal.
      await page.goto('/image-analysis', { waitUntil: 'load' });
      await waitForRouteReady(page, ROUTE_BY_SLUG['image-analysis']);
      await expect(page.locator('[data-model-info-open]')).toBeEnabled();

      await focusWithKeyboard(page, '#analyze-btn');
      let focus = await readActiveFocus(page);
      expectVisibleFocus(focus, `${viewport.name}: #analyze-btn`);
      expect(focus.boxShadow).toBe('none');
      if (viewport.desktop) {
        await capture(page, 'buttons-states-focus-button-desktop.png');
      }

      await focusWithKeyboard(page, '.model-info-trigger');
      focus = await readActiveFocus(page);
      expectVisibleFocus(focus, `${viewport.name}: .model-info-trigger`);

      await focusWithKeyboard(page, '#confidence-slider');
      focus = await readActiveFocus(page);
      expectVisibleFocus(focus, `${viewport.name}: range de confianza`);
      expect(focus.boxShadow, 'range sin doble anillo').toBe('none');

      await expect(page.locator('[data-model-info-open]')).toBeEnabled();
      await page.locator('[data-model-info-open]').click();
      const dialog = page.locator('#model-info-dialog');
      await expect(dialog).toBeVisible();
      await focusWithKeyboard(page, '#model-info-dialog .modal-close', {
        blur: false,
        maxTabs: 8,
      });
      focus = await readActiveFocus(page);
      expectVisibleFocus(focus, `${viewport.name}: .modal-close`);
      await page.keyboard.press('Tab');
      focus = await readActiveFocus(page);
      expect(focus.tag).toBe('summary');
      expectVisibleFocus(focus, `${viewport.name}: summary del modal`);
      await page.keyboard.press('Tab');
      focus = await readActiveFocus(page);
      expect(focus.text).toBe('Cerrar');
      expectVisibleFocus(focus, `${viewport.name}: Cerrar del modal`);
      expect(focus.boxShadow).toBe('none');
      if (viewport.desktop) {
        await capture(page, 'buttons-states-focus-modal-desktop.png');
      }
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();

      // Checkbox con foco visible en Terminal logs.
      await page.route('**/api/logs*', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ total: 0, logs: [] }),
        })
      );
      await page.goto('/terminal-logs', { waitUntil: 'load' });
      await waitForRouteReady(page, ROUTE_BY_SLUG['terminal-logs']);
      await focusWithKeyboard(page, '#auto-refresh');
      focus = await readActiveFocus(page);
      expectVisibleFocus(focus, `${viewport.name}: checkbox auto-refresh`);
      expect(focus.boxShadow, 'checkbox sin doble anillo').toBe('none');
      await page.unroute('**/api/logs*');

      // Inputs/selects con foco visible y sin doble anillo (sin box-shadow).
      await mockHistory(page);
      await page.goto('/logs', { waitUntil: 'load' });
      await waitForRouteReady(page, ROUTE_BY_SLUG.logs);
      await page.locator('#search-filename').click();
      focus = await readActiveFocus(page);
      expectVisibleFocus(focus, `${viewport.name}: input de búsqueda`);
      expect(focus.boxShadow, 'input sin doble anillo').toBe('none');
      await focusWithKeyboard(page, '#filter-type');
      focus = await readActiveFocus(page);
      expectVisibleFocus(focus, `${viewport.name}: select de tipo`);
      expect(focus.boxShadow, 'select sin doble anillo').toBe('none');
    }
  });

  test('toggle de clases: role=group, aria-pressed y estilo seleccionado sin cambiar clases', async ({
    page,
  }) => {
    await mockHistory(page);
    await mockRecordDetail(page);

    for (const viewport of VIEWPORTS) {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });
      await page.goto('/logs', { waitUntil: 'load' });
      await waitForRouteReady(page, ROUTE_BY_SLUG.logs);
      await expect(page.locator('#history-body')).toContainText('video_prueba.mp4');

      await page.locator('#history-body [title="Ver clases"]').first().click();
      const modal = page.locator('#cards-detail-modal');
      await expect(modal).toBeVisible();
      await expect(page.locator('#cards-detail-content')).toContainText('persons');
      await expect(
        modal.locator('.modal-dialog__footer button').filter({ hasText: 'Cerrar' })
      ).toHaveClass(/btn-secondary btn-sm/);

      const toggle = page.locator('#cards-view-toggle');
      await expect(toggle).toHaveAttribute('role', 'group');
      await expect(toggle).toHaveAttribute('aria-label', 'Vista de clases');
      await expect(toggle).toHaveAttribute('aria-controls', 'cards-detail-content');

      const grouped = page.locator('#view-grouped-btn');
      const individual = page.locator('#view-individual-btn');
      await expect(grouped).toHaveText('Agrupado');
      await expect(individual).toHaveText('Individual');
      await expect(grouped).toHaveAttribute('aria-pressed', 'true');
      await expect(individual).toHaveAttribute('aria-pressed', 'false');
      await expect(grouped).toHaveClass(/btn-secondary btn-sm btn-toggle/);
      await expect(individual).toHaveClass(/btn-secondary btn-sm btn-toggle/);

      await page.mouse.move(0, 0);
      await expectStyle(
        grouped,
        {
          backgroundColor: BUTTON_COLORS.toggleSelectedBg,
          borderTopColor: BUTTON_COLORS.toggleSelectedBorder,
          color: BUTTON_COLORS.toggleSelectedFg,
        },
        `${viewport.name}: Agrupado seleccionado`
      );
      await expectStyle(
        individual,
        {
          backgroundColor: BUTTON_COLORS.toggleIdleBg,
          borderTopColor: BUTTON_COLORS.toggleIdleBorder,
          color: BUTTON_COLORS.toggleIdleFg,
        },
        `${viewport.name}: Individual sin seleccionar`
      );

      // Pulsar Individual cambia aria-pressed y el estilo, sin tocar las clases.
      await individual.click();
      await expect(individual).toHaveAttribute('aria-pressed', 'true');
      await expect(grouped).toHaveAttribute('aria-pressed', 'false');
      await expect(individual).toHaveClass(/btn-secondary btn-sm btn-toggle/);
      await expect(grouped).toHaveClass(/btn-secondary btn-sm btn-toggle/);
      await expect(individual).not.toHaveClass(/btn-primary/);
      await expect(grouped).not.toHaveClass(/btn-primary/);
      // Seleccionado + hover: fondo naranja más intenso.
      await individual.hover();
      await expectStyle(
        individual,
        {
          backgroundColor: BUTTON_COLORS.toggleSelectedHoverBg,
          borderTopColor: BUTTON_COLORS.toggleSelectedBorder,
          color: BUTTON_COLORS.toggleSelectedFg,
        },
        `${viewport.name}: Individual seleccionado con hover`
      );
      await page.mouse.move(0, 0);
      await expectStyle(
        individual,
        {
          backgroundColor: BUTTON_COLORS.toggleSelectedBg,
          borderTopColor: BUTTON_COLORS.toggleSelectedBorder,
          color: BUTTON_COLORS.toggleSelectedFg,
        },
        `${viewport.name}: Individual seleccionado`
      );
      await expectStyle(
        grouped,
        {
          backgroundColor: BUTTON_COLORS.toggleIdleBg,
          borderTopColor: BUTTON_COLORS.toggleIdleBorder,
          color: BUTTON_COLORS.toggleIdleFg,
        },
        `${viewport.name}: Agrupado sin seleccionar`
      );
      await expect(page.locator('#cards-detail-content')).toContainText('knife');
      await expect(
        page.locator('#cards-detail-content .modal-cards-grid > *')
      ).toHaveCount(3);

      // Evidencia del estado seleccionado en el modal (escritorio y móvil).
      await capture(page, `buttons-states-selected-modal-${viewport.file}.png`);

      // Volver a Agrupado restaura contenido y selección.
      await grouped.click();
      await expect(grouped).toHaveAttribute('aria-pressed', 'true');
      await expect(individual).toHaveAttribute('aria-pressed', 'false');
      await expect(grouped).toHaveClass(/btn-secondary btn-sm btn-toggle/);
      await expect(individual).toHaveClass(/btn-secondary btn-sm btn-toggle/);
      await page.mouse.move(0, 0);
      await expectStyle(
        grouped,
        {
          backgroundColor: BUTTON_COLORS.toggleSelectedBg,
          borderTopColor: BUTTON_COLORS.toggleSelectedBorder,
          color: BUTTON_COLORS.toggleSelectedFg,
        },
        `${viewport.name}: Agrupado seleccionado de nuevo`
      );
      await expect(page.locator('#cards-detail-content')).toContainText('persons');
      await expect(
        page.locator('#cards-detail-content .modal-cards-grid > *')
      ).toHaveCount(2);

      await modal.locator('button:has-text("Cerrar")').click();
      await expect(modal).toBeHidden();
    }
  });

  test('carga estable: ancho ±1px, disabled, aria-busy, spinner y restauración en imagen, stream y live', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await mockLiveAux(page);

    for (const viewport of VIEWPORTS) {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });

      // --- Imagen: éxito ---
      await page.unroute('**/analyze-image*').catch(() => {});
      await page.unroute('**/tasks/image-task-loading').catch(() => {});
      const imageSuccessGate = createGate();
      await page.route('**/analyze-image*', async (route) => {
        await imageSuccessGate.promise;
        await route.fulfill({
          status: 202,
          contentType: 'application/json',
          body: JSON.stringify({ task_id: 'image-task-loading' }),
        });
      });
      await page.route('**/tasks/image-task-loading', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ status: 'completed', progress: 100, result: IMAGE_RESULT }),
        })
      );
      await page.goto('/image-analysis', { waitUntil: 'load' });
      await waitForRouteReady(page, ROUTE_BY_SLUG['image-analysis']);
      await page.locator('#image-input').setInputFiles({
        name: 'prueba.png',
        mimeType: 'image/png',
        buffer: SAMPLE_IMAGE_BUFFER,
      });
      const imageBtn = page.locator('#analyze-btn');
      await page.mouse.move(0, 0);
      const imageBefore = await readButtonState(imageBtn);
      await imageBtn.click();
      await expect(imageBtn).toHaveAttribute('aria-busy', 'true');
      await expect(imageBtn).toBeDisabled();
      await expect(imageBtn.locator('.spinner')).toBeVisible();
      await expect(imageBtn).toContainText('Procesando…');
      const imageDuring = await readButtonState(imageBtn);
      expect(
        Math.abs(imageBefore.width - imageDuring.width),
        `${viewport.name}: imagen mantiene ancho durante la carga`
      ).toBeLessThanOrEqual(1);
      expect(imageDuring.hasSpinner).toBe(true);
      expect(imageDuring.spinnerHidden).toBe('true');
      expect(imageDuring.minWidth).not.toBe('');

      imageSuccessGate.release();
      await expect(page.locator('#results-section')).toBeVisible({
        timeout: 10_000,
      });
      await expect(imageBtn).toBeEnabled();
      await expect(imageBtn).not.toHaveAttribute('aria-busy', 'true');
      await expect(imageBtn.locator('.spinner')).toHaveCount(0);
      await expect(imageBtn).toContainText('Iniciar análisis');
      await expect(imageBtn).toHaveClass(/btn-primary/);
      const imageAfter = await readButtonState(imageBtn);
      expect(imageAfter.hasSpinner).toBe(false);
      expect(imageAfter.iconsHidden).toBe(true);

      // --- Imagen: error ---
      await page.unroute('**/analyze-image*');
      const imageErrorGate = createGate();
      await page.route('**/analyze-image*', async (route) => {
        await imageErrorGate.promise;
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Fallo simulado' }),
        });
      });
      await page.mouse.move(0, 0);
      const imageErrorBefore = await readButtonState(imageBtn);
      await imageBtn.click();
      await expect(imageBtn).toHaveAttribute('aria-busy', 'true');
      const imageErrorDuring = await readButtonState(imageBtn);
      expect(
        Math.abs(imageErrorBefore.width - imageErrorDuring.width),
        `${viewport.name}: imagen mantiene ancho durante el error`
      ).toBeLessThanOrEqual(1);
      imageErrorGate.release();
      await expect(page.locator('#error-message')).toBeVisible({ timeout: 10_000 });
      await expect(page.locator('#error-message')).toContainText('Fallo simulado');
      await expect(imageBtn).toBeEnabled();
      await expect(imageBtn).not.toHaveAttribute('aria-busy', 'true');
      await expect(imageBtn.locator('.spinner')).toHaveCount(0);
      await expect(imageBtn).toContainText('Iniciar análisis');
      await expect(imageBtn).toHaveClass(/btn-primary/);

      // --- Stream: éxito ---
      await page.unroute('**/live/start').catch(() => {});
      await page.unroute('**/live/stop').catch(() => {});
      const streamSuccessGate = createGate();
      await page.route('**/live/start', async (route) => {
        await streamSuccessGate.promise;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true }),
        });
      });
      await page.route('**/live/stop', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true }),
        })
      );
      await page.goto('/stream-analysis', { waitUntil: 'load' });
      await waitForRouteReady(page, ROUTE_BY_SLUG['stream-analysis']);
      const startMonitoring = page.locator('#startMonitoring');
      await page.mouse.move(0, 0);
      const streamBefore = await readButtonState(startMonitoring);
      await startMonitoring.click();
      await expect(startMonitoring).toHaveAttribute('aria-busy', 'true');
      await expect(startMonitoring).toBeDisabled();
      await expect(startMonitoring.locator('.spinner')).toBeVisible();
      await expect(startMonitoring).toContainText('Conectando…');
      const streamDuring = await readButtonState(startMonitoring);
      expect(
        Math.abs(streamBefore.width - streamDuring.width),
        `${viewport.name}: stream mantiene ancho durante la carga`
      ).toBeLessThanOrEqual(1);
      expect(streamDuring.spinnerHidden).toBe('true');
      await capture(
        page,
        `buttons-states-loading-stream-${viewport.file}.png`,
        startMonitoring
      );
      streamSuccessGate.release();
      await expect(startMonitoring).toContainText(/Detener monitoreo/i, {
        timeout: 10_000,
      });
      await expect(startMonitoring).toBeEnabled();
      await expect(startMonitoring).not.toHaveAttribute('aria-busy', 'true');
      await expect(startMonitoring.locator('.spinner')).toHaveCount(0);
      await expect(startMonitoring).toHaveClass(/btn-danger/);
      await expect(startMonitoring.locator('svg.icon use')).toHaveAttribute(
        'href',
        '#icon-stop-bold'
      );
      await page.mouse.move(0, 0);
      await startMonitoring.click();
      await expect(startMonitoring).toContainText(/Iniciar monitoreo/i, {
        timeout: 10_000,
      });
      await expect(startMonitoring).toHaveClass(/btn-primary/);
      await expect(startMonitoring).toBeEnabled();
      await expect(startMonitoring).not.toHaveAttribute('aria-busy', 'true');

      // --- Stream: error ---
      await page.unroute('**/live/start');
      const streamErrorGate = createGate();
      await page.route('**/live/start', async (route) => {
        await streamErrorGate.promise;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: false,
            message: 'No se pudo abrir la cámara',
          }),
        });
      });
      await page.mouse.move(0, 0);
      const streamErrorBefore = await readButtonState(startMonitoring);
      await startMonitoring.click();
      await expect(startMonitoring).toHaveAttribute('aria-busy', 'true');
      const streamErrorDuring = await readButtonState(startMonitoring);
      expect(
        Math.abs(streamErrorBefore.width - streamErrorDuring.width),
        `${viewport.name}: stream mantiene ancho durante el error`
      ).toBeLessThanOrEqual(1);
      streamErrorGate.release();
      await expect(page.locator('#stream-error-message')).toBeVisible({
        timeout: 10_000,
      });
      await expect(page.locator('#stream-error-message')).toContainText(
        'No se pudo abrir la cámara'
      );
      await expect(startMonitoring).toBeEnabled();
      await expect(startMonitoring).not.toHaveAttribute('aria-busy', 'true');
      await expect(startMonitoring.locator('.spinner')).toHaveCount(0);
      await expect(startMonitoring).toContainText('Iniciar monitoreo');
      await expect(startMonitoring).toHaveClass(/btn-primary/);

      // --- Live legado: éxito (start y stop) ---
      await page.unroute('**/live/start');
      await page.unroute('**/live/stop');
      const liveStartGate = createGate();
      const liveStopGate = createGate();
      await page.route('**/live/start', async (route) => {
        await liveStartGate.promise;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true }),
        });
      });
      await page.route('**/live/stop', async (route) => {
        await liveStopGate.promise;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true }),
        });
      });
      await page.goto('/live', { waitUntil: 'load' });
      await waitForRouteReady(page, ROUTE_BY_SLUG.live);
      const startBtn = page.locator('#startBtn');
      const stopBtn = page.locator('#stopBtn');
      await page.mouse.move(0, 0);
      const liveBefore = await readButtonState(startBtn);
      await startBtn.click();
      await expect(startBtn).toHaveAttribute('aria-busy', 'true');
      await expect(startBtn).toBeDisabled();
      await expect(startBtn.locator('.spinner')).toBeVisible();
      await expect(startBtn).toContainText('Conectando…');
      const liveDuring = await readButtonState(startBtn);
      expect(
        Math.abs(liveBefore.width - liveDuring.width),
        `${viewport.name}: live mantiene ancho al conectar`
      ).toBeLessThanOrEqual(1);
      liveStartGate.release();
      await expect(stopBtn).toBeVisible({ timeout: 10_000 });
      await expect(startBtn).toBeEnabled();
      await expect(startBtn).not.toHaveAttribute('aria-busy', 'true');
      await expect(startBtn).toContainText('Iniciar monitoreo');

      await page.mouse.move(0, 0);
      const stopBefore = await readButtonState(stopBtn);
      await stopBtn.click();
      await expect(stopBtn).toHaveAttribute('aria-busy', 'true');
      await expect(stopBtn).toBeDisabled();
      await expect(stopBtn.locator('.spinner')).toBeVisible();
      await expect(stopBtn).toContainText('Desconectando…');
      const stopDuring = await readButtonState(stopBtn);
      expect(
        Math.abs(stopBefore.width - stopDuring.width),
        `${viewport.name}: live mantiene ancho al desconectar`
      ).toBeLessThanOrEqual(1);
      liveStopGate.release();
      await expect(startBtn).toBeVisible({ timeout: 10_000 });
      await expect(stopBtn).toBeHidden();
      await expect(stopBtn).toBeEnabled();
      await expect(stopBtn).not.toHaveAttribute('aria-busy', 'true');
      await expect(stopBtn).toContainText('Detener transmisión');

      // --- Live legado: error ---
      await page.unroute('**/live/start');
      const liveErrorGate = createGate();
      await page.route('**/live/start', async (route) => {
        await liveErrorGate.promise;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: false,
            message: 'No se pudo abrir la cámara',
          }),
        });
      });
      await page.mouse.move(0, 0);
      const liveErrorBefore = await readButtonState(startBtn);
      await startBtn.click();
      await expect(startBtn).toHaveAttribute('aria-busy', 'true');
      const liveErrorDuring = await readButtonState(startBtn);
      expect(
        Math.abs(liveErrorBefore.width - liveErrorDuring.width),
        `${viewport.name}: live mantiene ancho durante el error`
      ).toBeLessThanOrEqual(1);
      liveErrorGate.release();
      await expect(page.locator('#live-error-message')).toBeVisible({
        timeout: 10_000,
      });
      await expect(page.locator('#live-error-message')).toContainText(
        'No se pudo abrir la cámara'
      );
      await expect(startBtn).toBeEnabled();
      await expect(startBtn).not.toHaveAttribute('aria-busy', 'true');
      await expect(startBtn.locator('.spinner')).toHaveCount(0);
      await expect(startBtn).toContainText('Iniciar monitoreo');
      await expect(startBtn).toHaveClass(/btn-primary/);
    }
  });

  test('doble clic en stream y live: una sola petición de start y stop', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockLiveAux(page);

    const counts = { start: 0, stop: 0 };
    await page.route('**/live/start', async (route) => {
      counts.start += 1;
      await wait(2000);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true }),
      });
    });
    await page.route('**/live/stop', async (route) => {
      counts.stop += 1;
      await wait(2000);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true }),
      });
    });

    // Stream: doble clic + clics programáticos mientras la petición sigue en vuelo.
    await page.goto('/stream-analysis', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG['stream-analysis']);
    const startMonitoring = page.locator('#startMonitoring');
    await startMonitoring.dblclick({ force: true });
    await expect(startMonitoring).toBeDisabled();
    await startMonitoring.evaluate((el) => {
      el.click();
      el.click();
    });
    await expect(startMonitoring).toContainText(/Detener monitoreo/i, {
      timeout: 10_000,
    });
    expect(counts.start, 'stream: una sola petición /live/start').toBe(1);

    await startMonitoring.dblclick({ force: true });
    await expect(startMonitoring).toBeDisabled();
    await startMonitoring.evaluate((el) => {
      el.click();
      el.click();
    });
    await expect(startMonitoring).toContainText(/Iniciar monitoreo/i, {
      timeout: 10_000,
    });
    expect(counts.stop, 'stream: una sola petición /live/stop').toBe(1);

    // Live legado.
    counts.start = 0;
    counts.stop = 0;
    await page.goto('/live', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG.live);
    const startBtn = page.locator('#startBtn');
    const stopBtn = page.locator('#stopBtn');
    await startBtn.dblclick({ force: true });
    await expect(startBtn).toBeDisabled();
    await startBtn.evaluate((el) => {
      el.click();
      el.click();
    });
    await expect(stopBtn).toBeVisible({ timeout: 10_000 });
    expect(counts.start, 'live: una sola petición /live/start').toBe(1);

    await stopBtn.dblclick({ force: true });
    await expect(stopBtn).toBeDisabled();
    await stopBtn.evaluate((el) => {
      el.click();
      el.click();
    });
    await expect(startBtn).toBeVisible({ timeout: 10_000 });
    expect(counts.stop, 'live: una sola petición /live/stop').toBe(1);
  });

  test('copiar: deshabilitado al cargar o fallar, Copiado temporal y anuncio role=status', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await mockHistory(page);

    for (const viewport of VIEWPORTS) {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });

      // --- Historial: modal JSON ---
      await page.unroute('**/record-detail/**').catch(() => {});
      const recordDetailGate = createGate();
      await page.route('**/record-detail/**', async (route) => {
        await recordDetailGate.promise;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(RECORD_DETAIL),
        });
      });
      await page.goto('/logs', { waitUntil: 'load' });
      await waitForRouteReady(page, ROUTE_BY_SLUG.logs);
      await expect(page.locator('#history-body')).toContainText('video_prueba.mp4');
      await page.locator('#history-body [title="Ver JSON"]').first().click();
      const jsonModal = page.locator('#json-detail-modal');
      await expect(jsonModal).toBeVisible();
      const copyBtn = page.locator('#copy-json-detail-btn');
      const copyStatus = page.locator('#copy-json-detail-status');
      await expect(copyStatus).toHaveAttribute('role', 'status');
      await expect(copyStatus).toHaveAttribute('aria-live', 'polite');

      // Deshabilitado mientras carga el detalle.
      await expect(copyBtn).toBeDisabled();
      await expect(page.locator('#json-detail-content')).toContainText('Cargando…');
      recordDetailGate.release();
      await expect(copyBtn).toBeEnabled({ timeout: 10_000 });
      await expect(page.locator('#json-detail-content')).toContainText('class_groups');
      await expect(copyBtn).toHaveClass(/btn-secondary btn-sm/);
      await expect(copyBtn).toContainText('Copiar JSON');

      // Clic simple → Copiado y restauración tras ~2 s.
      await copyBtn.click();
      await expect(copyBtn).toContainText('Copiado');
      await expect(copyBtn.locator('.material-symbols-outlined')).toHaveText('check');
      await expect(copyBtn.locator('.material-symbols-outlined')).toHaveAttribute(
        'aria-hidden',
        'true'
      );
      await expect(copyStatus).toHaveText('Copiado');
      await expect(copyBtn).toContainText('Copiar JSON', { timeout: 5000 });
      await expect(copyStatus).toHaveText('');

      // Doble clic < 2 s: el segundo clic reinicia el temporizador (sigue Copiado
      // pasados 2 s desde el primero y restaura ~2 s después del segundo).
      await copyBtn.click();
      await expect(copyBtn).toContainText('Copiado');
      await page.waitForTimeout(1100);
      await copyBtn.click();
      await page.waitForTimeout(1000);
      await expect(copyBtn).toContainText('Copiado');
      await expect(copyStatus).toHaveText('Copiado');
      await expect(copyBtn).toContainText('Copiar JSON', { timeout: 5000 });
      await expect(copyStatus).toHaveText('');
      await expect(copyBtn).toBeEnabled();

      await page.locator('#json-detail-modal button:has-text("Cerrar")').click();
      await expect(jsonModal).toBeHidden();

      // Si falla la carga del detalle, el botón permanece deshabilitado.
      await page.unroute('**/record-detail/**');
      await page.route('**/record-detail/**', async (route) => {
        await wait(400);
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{}',
        });
      });
      await page.locator('#history-body [title="Ver JSON"]').first().click();
      await expect(jsonModal).toBeVisible();
      await expect(copyBtn).toBeDisabled();
      await expect(page.locator('#json-detail-content')).toContainText(
        'No se pudo cargar el detalle',
        { timeout: 10_000 }
      );
      await expect(copyBtn).toBeDisabled();
      await expect(copyStatus).toHaveText('');
      await page.locator('#json-detail-modal button:has-text("Cerrar")').click();
      await expect(jsonModal).toBeHidden();

      // --- Terminal logs: Copiar todo deshabilitado al cargar y si falla ---
      await page.unroute('**/api/logs*').catch(() => {});
      const logsGate = createGate();
      await page.route('**/api/logs*', async (route) => {
        await logsGate.promise;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            total: 1,
            logs: [
              {
                timestamp: '12:00:00',
                level: 'INFO',
                logger: 'iris.app',
                message: 'Servidor iniciado',
                line: 1,
              },
            ],
          }),
        });
      });
      await page.goto('/terminal-logs', { waitUntil: 'load' });
      const copyAll = page.locator('#copy-logs-btn');
      const copyAllStatus = page.locator('#copy-logs-status');
      await expect(copyAll).toBeDisabled();
      logsGate.release();
      await expect(copyAll).toBeEnabled({ timeout: 10_000 });
      await expect(page.locator('#logs-body')).toContainText('Servidor iniciado');
      await expect(copyAllStatus).toHaveAttribute('role', 'status');
      await expect(copyAllStatus).toHaveAttribute('aria-live', 'polite');
      await copyAll.click();
      await expect(copyAll).toContainText('Copiado');
      await expect(copyAllStatus).toHaveText('Copiado');
      await expect(copyAll).toContainText('Copiar todo', { timeout: 5000 });
      await expect(copyAllStatus).toHaveText('');

      await page.unroute('**/api/logs*');
      await page.route('**/api/logs*', (route) =>
        route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'error' }),
        })
      );
      await page.goto('/terminal-logs', { waitUntil: 'load' });
      await expect(page.locator('#logs-body')).toContainText(
        'No se pudieron cargar los logs',
        { timeout: 10_000 }
      );
      await expect(copyAll).toBeDisabled();
      await page.unroute('**/api/logs*');
    }
  });

  test('contribuidores: sin span.btn-*, sin interactivos anidados y foco visible en tarjetas', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    const ctaIconFontSizes = [];

    for (const viewport of VIEWPORTS) {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });
      await page.goto('/contributors', { waitUntil: 'load' });
      await waitForRouteReady(page, ROUTE_BY_SLUG.contributors);

      const result = await page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll('a.surface-card'));
        return {
          btnSpans: Array.from(document.querySelectorAll('span[class*="btn-"]')).map(
            (el) => el.className
          ),
          cardCount: cards.length,
          nestedInteractive: cards.map(
            (card) =>
              card.querySelectorAll(
                'a, button, input, select, textarea, [role="button"], [role="link"], [tabindex]'
              ).length
          ),
          ctas: cards.map((card) => {
            const cta = card.querySelector('.card-cta');
            if (!cta) return null;
            const icon = cta.querySelector('.material-symbols-outlined');
            return {
              tag: cta.tagName,
              role: cta.getAttribute('role'),
              tabindex: cta.getAttribute('tabindex'),
              href: cta.getAttribute('href'),
              iconHidden: icon ? icon.getAttribute('aria-hidden') : null,
              iconFontSize: icon ? getComputedStyle(icon).fontSize : null,
            };
          }),
          externalLinks: Array.from(
            document.querySelectorAll('main a[target="_blank"]')
          ).map((a) => ({
            href: a.getAttribute('href'),
            tabindex: a.getAttribute('tabindex'),
            rel: a.getAttribute('rel'),
          })),
        };
      });

      expect(result.btnSpans, 'cero span.btn-* en contribuidores').toEqual([]);
      expect(result.cardCount).toBe(2);
      for (const count of result.nestedInteractive) {
        expect(count, 'ningún interactivo anidado dentro de las tarjetas').toBe(0);
      }
      for (const cta of result.ctas) {
        expect(cta, 'cada tarjeta incluye .card-cta').not.toBeNull();
        expect(cta.tag).toBe('SPAN');
        expect(cta.role).toBeNull();
        expect(cta.tabindex).toBeNull();
        expect(cta.href).toBeNull();
        expect(cta.iconHidden).toBe('true');
        ctaIconFontSizes.push({
          viewport: viewport.name,
          fontSize: cta.iconFontSize,
        });
      }
      expect(result.externalLinks.length).toBeGreaterThanOrEqual(4);
      for (const link of result.externalLinks) {
        expect(link.tabindex, `${link.href}: enlace enfocable`).toBeNull();
        expect(link.rel, `${link.href}: rel seguro`).toContain('noopener');
      }

      // Foco por teclado en la tarjeta enlazada: anillo naranja y CTA resaltada.
      await focusWithKeyboard(page, 'a.surface-card');
      const focus = await readActiveFocus(page);
      expectVisibleFocus(focus, `${viewport.name}: tarjeta enlazada`);
      await page.waitForTimeout(260);
      const ctaFocused = await page.evaluate(() => {
        const card = document.activeElement;
        const cta = card ? card.querySelector('.card-cta') : null;
        if (!cta) return null;
        return {
          color: getComputedStyle(cta).color,
          gap: getComputedStyle(cta).gap,
        };
      });
      expect(ctaFocused, '.card-cta presente en la tarjeta enfocada').not.toBeNull();
      expect(ctaFocused.color, 'CTA resaltada al enfocar la tarjeta').toBe(
        BUTTON_COLORS.primary
      );
      expect(ctaFocused.gap).toBe('8px');
      if (viewport.desktop) {
        await capture(page, 'buttons-states-focus-contributors-desktop.png');
      }

      // Enlace de licencia CC BY 4.0 con foco visible.
      await focusWithKeyboard(
        page,
        'main a[href="https://creativecommons.org/licenses/by/4.0/"]',
        { blur: false }
      );
      const licenseFocus = await readActiveFocus(page);
      expectVisibleFocus(licenseFocus, `${viewport.name}: enlace de licencia`);
      expect(licenseFocus.text).toContain('CC BY 4.0');
    }

    // Contrato de iconografía del CTA: `fonts.css` declara 24px por defecto en
    // `@layer components` y `.card-cta` impone 16px para la flecha.
    expect(ctaIconFontSizes.length).toBe(4);
    for (const icon of ctaIconFontSizes) {
      expect(
        icon.fontSize,
        `${icon.viewport}: font-size del icono .card-cta (fonts.css declara 24px en @layer components; .card-cta impone ${BUTTON_METRICS.icon.small}px)`
      ).toBe(`${BUTTON_METRICS.icon.small}px`);
    }

    expectNoErrors(errors, 'contribuidores');
  });

  test('copiar: error de portapapeles (ausente, lanza o rechaza) sin excepción ni alert y con status visible', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const pageErrors = [];
    const dialogs = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockHistory(page);
    await mockRecordDetail(page);

    const ERROR_COPY = 'No se pudo copiar al portapapeles.';

    async function setClipboard(mode) {
      await page.evaluate((value) => {
        if (value === 'absent') {
          Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            get: () => undefined,
          });
        } else if (value === 'throws') {
          Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
              writeText: () => {
                throw new Error('fallo síncrono del portapapeles');
              },
            },
          });
        } else if (value === 'rejects') {
          Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
              writeText: () =>
                Promise.reject(new Error('fallo asíncrono del portapapeles')),
            },
          });
        } else if (value === 'ok') {
          Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: () => Promise.resolve() },
          });
        }
      }, mode);
    }

    async function expectCopyError(btn, status, idleLabel) {
      await expect(btn).toBeEnabled();
      await expect(btn).toContainText(idleLabel);
      await expect(status).toHaveText(ERROR_COPY);
      await expect(status).toHaveAttribute('role', 'status');
      await expect(status).toHaveAttribute('aria-live', 'polite');
      await expect(status).toHaveClass(/text-error/);
      await expect(status).toHaveClass(/text-sm/);
      await expect(status).not.toHaveClass(/sr-only/);
      await expect(status).toBeVisible();
      const box = await status.boundingBox();
      expect(box, 'status de error visible con caja real').not.toBeNull();
      expect(box.width, 'status de error ancho visible').toBeGreaterThan(1);
      expect(box.height, 'status de error alto visible').toBeGreaterThan(1);
    }

    async function expectCopyIdle(status) {
      await expect(status).toHaveText('');
      await expect(status).toHaveClass(/sr-only/);
      await expect(status).not.toHaveClass(/text-error/);
      await expect(status).not.toHaveClass(/text-sm/);
    }

    // --- Historial: modal JSON ---
    await page.goto('/logs', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG.logs);
    await expect(page.locator('#history-body')).toContainText('video_prueba.mp4');
    await page.locator('#history-body [title="Ver JSON"]').first().click();
    const jsonModal = page.locator('#json-detail-modal');
    await expect(jsonModal).toBeVisible();
    const detailBtn = page.locator('#copy-json-detail-btn');
    const detailStatus = page.locator('#copy-json-detail-status');
    await expect(detailBtn).toBeEnabled();

    let capturedError = false;
    for (const mode of ['absent', 'throws', 'rejects']) {
      await setClipboard(mode);
      await detailBtn.click();
      await expectCopyError(detailBtn, detailStatus, 'Copiar JSON');
      if (!capturedError) {
        await capture(page, 'buttons-copy-error-desktop.png');
        capturedError = true;
      }
    }
    // Cerrar y reabrir reinicia el estado a sr-only vacío.
    await jsonModal.locator('button:has-text("Cerrar")').click();
    await expect(jsonModal).toBeHidden();
    await page.locator('#history-body [title="Ver JSON"]').first().click();
    await expect(jsonModal).toBeVisible();
    await expect(detailBtn).toBeEnabled();
    await expectCopyIdle(detailStatus);
    // Éxito posterior: "Copiado" ~2 s y sr-only con "Copiado".
    await setClipboard('ok');
    await detailBtn.click();
    await expect(detailBtn).toContainText('Copiado');
    await expect(detailStatus).toHaveText('Copiado');
    await expect(detailStatus).toHaveClass(/sr-only/);
    await expect(detailStatus).not.toHaveClass(/text-error/);
    await expect(detailBtn).toContainText('Copiar JSON', { timeout: 5000 });
    await expect(detailStatus).toHaveText('');
    await expect(detailStatus).not.toHaveClass(/text-error/);
    await jsonModal.locator('button:has-text("Cerrar")').click();
    await expect(jsonModal).toBeHidden();

    // --- Terminal logs: Copiar todo ---
    await page.route('**/api/logs*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          total: 1,
          logs: [
            {
              timestamp: '12:00:00',
              level: 'INFO',
              logger: 'iris.app',
              message: 'Servidor iniciado',
              line: 1,
            },
          ],
        }),
      })
    );
    await page.goto('/terminal-logs', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG['terminal-logs']);
    const copyAll = page.locator('#copy-logs-btn');
    const copyAllStatus = page.locator('#copy-logs-status');
    await expect(copyAll).toBeEnabled();
    await page.locator('#auto-refresh').uncheck();

    for (const mode of ['absent', 'throws', 'rejects']) {
      await setClipboard(mode);
      await copyAll.click();
      await expectCopyError(copyAll, copyAllStatus, 'Copiar todo');
    }
    await setClipboard('ok');
    await copyAll.click();
    await expect(copyAll).toContainText('Copiado');
    await expect(copyAllStatus).toHaveText('Copiado');
    await expect(copyAllStatus).toHaveClass(/sr-only/);
    await expect(copyAll).toContainText('Copiar todo', { timeout: 5000 });
    await expectCopyIdle(copyAllStatus);

    // --- Terminal logs: modal JSON ---
    await page.locator('#logs-body button[data-action="json"]').first().click();
    const logModal = page.locator('#json-modal');
    await expect(logModal).toBeVisible();
    const modalCopy = page.locator('#copy-json-btn');
    const modalStatus = page.locator('#copy-json-status');
    await expect(modalCopy).toBeEnabled();
    for (const mode of ['absent', 'throws', 'rejects']) {
      await setClipboard(mode);
      await modalCopy.click();
      await expectCopyError(modalCopy, modalStatus, 'Copiar JSON');
    }
    await logModal
      .locator('.modal-dialog__footer button')
      .filter({ hasText: 'Cerrar' })
      .click();
    await expect(logModal).toBeHidden();
    await page.locator('#logs-body button[data-action="json"]').first().click();
    await expect(logModal).toBeVisible();
    await expectCopyIdle(modalStatus);
    await setClipboard('ok');
    await modalCopy.click();
    await expect(modalCopy).toContainText('Copiado');
    await expect(modalStatus).toHaveText('Copiado');
    await expect(modalStatus).toHaveClass(/sr-only/);
    await expect(modalCopy).toContainText('Copiar JSON', { timeout: 5000 });
    await expect(modalStatus).toHaveText('');

    expect(pageErrors, 'sin errores de página (excepciones no capturadas)').toEqual([]);
    expect(dialogs, 'sin diálogos alert() al fallar el portapapeles').toEqual([]);
  });

  test('live legado: foco start→stop→start, retorno tras fallo y sin robo de foco externo', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockLiveAux(page);
    let startResponse = { success: true };
    await page.route('**/live/start', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(startResponse),
      })
    );
    await page.route('**/live/stop', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true }),
      })
    );
    await page.goto('/live', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG.live);
    const startBtn = page.locator('#startBtn');
    const stopBtn = page.locator('#stopBtn');
    const activeId = () =>
      page.evaluate(() =>
        document.activeElement ? document.activeElement.id : null
      );

    // 1) Foco en startBtn → Enter → éxito: el foco pasa a stopBtn visible.
    await focusWithKeyboard(page, '#startBtn');
    await page.keyboard.press('Enter');
    await expect(stopBtn).toBeVisible({ timeout: 10_000 });
    await expect.poll(activeId).toBe('stopBtn');
    await expect(stopBtn).toBeFocused();
    expect(await stopBtn.isVisible(), 'stopBtn visible al recibir foco').toBe(true);
    expectVisibleFocus(
      await readActiveFocus(page),
      'live: foco visible en Detener tras iniciar'
    );

    // 2) Foco en stopBtn → Enter → detener: el foco vuelve a startBtn visible.
    await page.keyboard.press('Enter');
    await expect(startBtn).toBeVisible({ timeout: 10_000 });
    await expect.poll(activeId).toBe('startBtn');
    await expect(startBtn).toBeFocused();
    expect(await startBtn.isVisible(), 'startBtn visible al recibir foco').toBe(true);
    expectVisibleFocus(
      await readActiveFocus(page),
      'live: foco visible en Iniciar tras detener'
    );

    // 3) Fallo de inicio con foco en startBtn: el foco vuelve a startBtn.
    startResponse = { success: false, message: 'No se pudo abrir la cámara' };
    await focusWithKeyboard(page, '#startBtn');
    await page.keyboard.press('Enter');
    await expect(page.locator('#live-error-message')).toBeVisible({
      timeout: 10_000,
    });
    await expect(startBtn).toBeEnabled();
    await expect.poll(activeId).toBe('startBtn');
    await expect(startBtn).toBeFocused();

    // 4) Si la operación no parte del botón, no se roba el foco.
    startResponse = { success: true };
    await page.locator('#sourceType').focus();
    await page.evaluate(() => document.getElementById('startBtn').click());
    await expect(stopBtn).toBeVisible({ timeout: 10_000 });
    expect(
      await activeId(),
      'no roba foco al iniciar sin foco en el botón'
    ).toBe('sourceType');

    await page.locator('#sourceType').focus();
    await page.evaluate(() => document.getElementById('stopBtn').click());
    await expect(startBtn).toBeVisible({ timeout: 10_000 });
    expect(
      await activeId(),
      'no roba foco al detener sin foco en el botón'
    ).toBe('sourceType');

    startResponse = { success: false, message: 'No se pudo abrir la cámara' };
    await page.locator('#sourceType').focus();
    await page.evaluate(() => document.getElementById('startBtn').click());
    await expect(page.locator('#live-error-message')).toBeVisible({
      timeout: 10_000,
    });
    await expect(startBtn).toBeEnabled();
    expect(
      await activeId(),
      'no roba foco al fallar sin foco en el botón'
    ).toBe('sourceType');
  });

  test('estados vacíos en Historial y Terminal logs a 390×844; scroller visible con datos/error', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({
      width: MOBILE_VIEWPORT.width,
      height: MOBILE_VIEWPORT.height,
    });

    const emptyBox = (id) =>
      page.evaluate((elementId) => {
        const el = document.getElementById(elementId);
        const rect = el.getBoundingClientRect();
        return {
          top: rect.top,
          bottom: rect.bottom,
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
        };
      }, id);

    // --- Historial: vacío ---
    await page.route('**/combined-history*', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    );
    await page.goto('/logs', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG.logs);
    const historyEmpty = page.locator('#history-empty');
    const historyScroller = page.locator('#history-table-scroll');
    await expect(historyEmpty).toBeVisible();
    await expect(historyEmpty).toHaveText(
      'No se encontraron registros con estos filtros.'
    );
    await expect(historyScroller).toBeHidden();
    await expect(historyScroller).toHaveClass(/hidden/);
    await expect(page.locator('#history-body')).toHaveCount(1);
    expect(
      await page.locator('#history-body').evaluate((el) => el.innerHTML),
      'tbody vacío en Historial'
    ).toBe('');
    expect(await historyEmpty.getAttribute('role'), 'sin role=status').toBeNull();
    expect(
      await historyEmpty.getAttribute('aria-live'),
      'sin aria-live'
    ).toBeNull();
    await expect(page.locator('#pagination-info')).toHaveText(
      'Mostrando 0 registros'
    );
    const historyBox = await emptyBox('history-empty');
    expect(historyBox.top, 'historial vacío dentro del viewport (top)').toBeGreaterThanOrEqual(0);
    expect(
      historyBox.bottom,
      'historial vacío dentro del viewport (bottom)'
    ).toBeLessThanOrEqual(historyBox.innerHeight);
    expect(historyBox.scrollWidth).toBeLessThanOrEqual(historyBox.innerWidth + 1);
    await expectNoHorizontalOverflow(page, 'historial vacío móvil 390x844');
    await takeEvidence(page, 'buttons-empty-history-mobile.png');

    // --- Historial: con datos y con error, scroller visible y vacío oculto ---
    await page.unroute('**/combined-history*');
    await mockHistory(page);
    await page.goto('/logs', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG.logs);
    await expect(page.locator('#history-body')).toContainText('video_prueba.mp4');
    await expect(historyScroller).toBeVisible();
    await expect(historyScroller).not.toHaveClass(/hidden/);
    await expect(historyEmpty).toBeHidden();

    await page.unroute('**/combined-history*');
    await page.route('**/combined-history*', (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
    );
    await page.goto('/logs', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG.logs);
    await expect(page.locator('#history-body')).toContainText(
      'No se pudo cargar el historial',
      { timeout: 10_000 }
    );
    await expect(historyScroller).toBeVisible();
    await expect(historyEmpty).toBeHidden();
    await page.unroute('**/combined-history*');

    // --- Terminal logs: vacío ---
    await page.route('**/api/logs*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ total: 0, logs: [] }),
      })
    );
    await page.goto('/terminal-logs', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG['terminal-logs']);
    const logsEmpty = page.locator('#logs-empty');
    const logsScroller = page.locator('#logs-table-scroll');
    const copyLogsBtn = page.locator('#copy-logs-btn');
    await expect(logsEmpty).toBeVisible();
    await expect(logsEmpty).toHaveText('No hay logs disponibles.');
    await page.locator('#auto-refresh').uncheck();
    await expect(logsEmpty).toBeVisible();
    await expect(logsScroller).toBeHidden();
    await expect(logsScroller).toHaveClass(/hidden/);
    await expect(page.locator('#logs-body')).toHaveCount(1);
    expect(
      await page.locator('#logs-body').evaluate((el) => el.innerHTML),
      'tbody vacío en Terminal logs'
    ).toBe('');
    expect(await logsEmpty.getAttribute('role'), 'sin role=status').toBeNull();
    expect(await logsEmpty.getAttribute('aria-live'), 'sin aria-live').toBeNull();
    await expect(copyLogsBtn).toBeDisabled();
    await expect(page.locator('#pagination-info')).toContainText(
      'Mostrando 0 registros'
    );
    const logsBox = await emptyBox('logs-empty');
    expect(logsBox.top, 'terminal logs vacío dentro del viewport (top)').toBeGreaterThanOrEqual(0);
    expect(
      logsBox.bottom,
      'terminal logs vacío dentro del viewport (bottom)'
    ).toBeLessThanOrEqual(logsBox.innerHeight);
    expect(logsBox.scrollWidth).toBeLessThanOrEqual(logsBox.innerWidth + 1);
    await expectNoHorizontalOverflow(page, 'terminal logs vacío móvil 390x844');
    await takeEvidence(page, 'buttons-empty-terminal-logs-mobile.png');

    // --- Terminal logs: con datos y con error, scroller visible y vacío oculto ---
    await page.unroute('**/api/logs*');
    await page.route('**/api/logs*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          total: 1,
          logs: [
            {
              timestamp: '12:00:00',
              level: 'INFO',
              logger: 'iris.app',
              message: 'Servidor iniciado',
              line: 1,
            },
          ],
        }),
      })
    );
    await page.goto('/terminal-logs', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG['terminal-logs']);
    await expect(page.locator('#logs-body')).toContainText('Servidor iniciado');
    await expect(logsScroller).toBeVisible();
    await expect(logsScroller).not.toHaveClass(/hidden/);
    await expect(logsEmpty).toBeHidden();
    await expect(copyLogsBtn).toBeEnabled();

    await page.unroute('**/api/logs*');
    await page.route('**/api/logs*', (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
    );
    await page.goto('/terminal-logs', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG['terminal-logs']);
    await expect(page.locator('#logs-body')).toContainText(
      'No se pudieron cargar los logs',
      { timeout: 10_000 }
    );
    await expect(logsScroller).toBeVisible();
    await expect(logsEmpty).toBeHidden();
    await expect(copyLogsBtn).toBeDisabled();
    await page.unroute('**/api/logs*');
  });

  test('terminal logs: auto-refresh con respuesta vacía retardada no parpadea el estado vacío', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });

    const EMPTY_LOGS = { total: 0, logs: [] };
    const DATA_LOGS = {
      total: 1,
      logs: [
        {
          timestamp: '12:00:00',
          level: 'INFO',
          logger: 'iris.app',
          message: 'Servidor iniciado',
          line: 1,
        },
      ],
    };

    let behavior = { delay: 0, status: 200, body: EMPTY_LOGS };
    let requestCount = 0;
    let fulfilledCount = 0;
    let delayedFulfilled = 0;
    let activeRequests = 0;

    await page.route('**/api/logs*', async (route) => {
      requestCount += 1;
      activeRequests += 1;
      const current = behavior;
      try {
        if (current.delay > 0) {
          await new Promise((resolve) => setTimeout(resolve, current.delay));
        }
        await route.fulfill({
          status: current.status,
          contentType: 'application/json',
          body:
            typeof current.body === 'string'
              ? current.body
              : JSON.stringify(current.body),
        });
        fulfilledCount += 1;
        if (current.delay > 0) delayedFulfilled += 1;
      } finally {
        activeRequests -= 1;
      }
    });

    await page.goto('/terminal-logs', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG['terminal-logs']);
    const logsEmpty = page.locator('#logs-empty');
    const logsScroller = page.locator('#logs-table-scroll');
    const logsBody = page.locator('#logs-body');
    const copyLogsBtn = page.locator('#copy-logs-btn');
    const autoRefresh = page.locator('#auto-refresh');
    await expect(autoRefresh).toBeChecked();
    await expect(logsEmpty).toBeVisible();
    await expect(logsScroller).toBeHidden();
    await expect(copyLogsBtn).toBeDisabled();
    expect(fulfilledCount, 'carga inicial vacía completada').toBeGreaterThanOrEqual(1);

    // Observa cualquier cambio de clases en vacío/scroller durante la recarga.
    await page.evaluate(() => {
      const scroller = document.getElementById('logs-table-scroll');
      const empty = document.getElementById('logs-empty');
      const snapshot = () => ({
        scrollerHidden: scroller.classList.contains('hidden'),
        emptyHidden: empty.classList.contains('hidden'),
      });
      window.__logsEmptySnapshots = [];
      window.__logsEmptyObserver = new MutationObserver(() => {
        window.__logsEmptySnapshots.push(snapshot());
      });
      const options = { attributes: true, attributeFilter: ['class'] };
      window.__logsEmptyObserver.observe(scroller, options);
      window.__logsEmptyObserver.observe(empty, options);
    });

    // Auto-refresh activo: la siguiente recarga responde vacío tras > 2.5 s.
    const requestsBeforeDelay = requestCount;
    behavior = { delay: 2800, status: 200, body: EMPTY_LOGS };
    await expect
      .poll(() => requestCount, { timeout: 6000 })
      .toBeGreaterThan(requestsBeforeDelay);
    expect(activeRequests, 'petición retardada en vuelo').toBeGreaterThan(0);

    await page.waitForTimeout(700);
    expect(activeRequests, 'la petición retardada sigue en vuelo').toBeGreaterThan(0);
    await expect(logsEmpty, 'vacío visible durante la espera').toBeVisible();
    await expect(logsScroller, 'scroller oculto durante la espera').toBeHidden();
    expect(await logsBody.evaluate((el) => el.innerHTML)).toBe('');
    await expect(copyLogsBtn).toBeDisabled();
    expect(
      activeRequests,
      'la petición sigue en vuelo tras las comprobaciones'
    ).toBeGreaterThan(0);

    await page.waitForTimeout(500);
    await expect(logsEmpty, 'vacío visible antes de la respuesta').toBeVisible();
    await expect(logsScroller, 'scroller oculto antes de la respuesta').toBeHidden();

    // Al llegar la respuesta vacía, el estado vacío se mantiene.
    await expect
      .poll(() => delayedFulfilled, { timeout: 10_000 })
      .toBeGreaterThanOrEqual(1);
    await expect(logsEmpty).toBeVisible();
    await expect(logsScroller).toBeHidden();
    expect(await logsBody.evaluate((el) => el.innerHTML)).toBe('');
    await expect(copyLogsBtn).toBeDisabled();

    // Detener auto-refresh y esperar a que terminen las peticiones en vuelo.
    await autoRefresh.uncheck();
    await expect.poll(() => activeRequests, { timeout: 10_000 }).toBe(0);
    await expect(logsEmpty).toBeVisible();
    await expect(logsScroller).toBeHidden();

    const snapshots = await page.evaluate(() => {
      window.__logsEmptyObserver.disconnect();
      return window.__logsEmptySnapshots;
    });
    for (const snapshot of snapshots) {
      expect(
        snapshot,
        'sin parpadeo del estado vacío durante la recarga automática'
      ).toEqual({ scrollerHidden: true, emptyHidden: false });
    }

    // Con datos aparece la tabla y se oculta el bloque vacío.
    behavior = { delay: 0, status: 200, body: DATA_LOGS };
    const requestsBeforeData = requestCount;
    await page.locator('#filter-btn').click();
    await expect.poll(() => requestCount).toBeGreaterThan(requestsBeforeData);
    await expect(logsBody).toContainText('Servidor iniciado');
    await expect(logsScroller).toBeVisible();
    await expect(logsEmpty).toBeHidden();
    await expect(copyLogsBtn).toBeEnabled();

    // Con error, la tabla sigue visible con el mensaje de error.
    behavior = { delay: 0, status: 500, body: '{}' };
    const requestsBeforeError = requestCount;
    await page.locator('#filter-btn').click();
    await expect.poll(() => requestCount).toBeGreaterThan(requestsBeforeError);
    await expect(logsBody).toContainText('No se pudieron cargar los logs', {
      timeout: 10_000,
    });
    await expect(logsScroller).toBeVisible();
    await expect(logsEmpty).toBeHidden();
    await expect(copyLogsBtn).toBeDisabled();
  });
});
