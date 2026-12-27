// @ts-check
const { test, expect } = require('@playwright/test');
const {
  ROUTES,
  SAMPLE_IMAGE_BUFFER,
  SAMPLE_IMAGE_DATA_URI,
  attachErrorCollectors,
  expectNoErrors,
  waitForRouteReady,
  expectDecorativeIconsHidden,
  takeEvidence,
} = require('./helpers');

const ROUTE_BY_SLUG = Object.fromEntries(ROUTES.map((r) => [r.slug, r]));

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

const HISTORY_VIDEO_ITEM = {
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
};

async function expectRenderedIcon(icon, label) {
  const rendered = await icon.evaluate((element) => {
    const use = element.querySelector('use');
    const reference = use
      ? use.getAttribute('href') || use.getAttribute('xlink:href') || ''
      : '';
    const box = element.getBBox();
    return {
      targetExists: Boolean(reference && document.querySelector(reference)),
      width: box.width,
      height: box.height,
    };
  });
  expect(rendered.targetExists, `${label}: símbolo SVG inexistente`).toBe(true);
  expect(rendered.width, `${label}: ancho dibujado`).toBeGreaterThan(0);
  expect(rendered.height, `${label}: alto dibujado`).toBeGreaterThan(0);
}

test.describe('Iconos Solar en navegación y acciones principales', () => {
  test('Inicio usa home-2-bold con tamaño 16/18 y el grid conserva Material Symbols', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/image-analysis', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG['image-analysis']);

    const homeIcon = page.locator('.app-header-action svg.icon');
    await expect(homeIcon).toHaveCount(1);
    await expect(homeIcon.locator('use')).toHaveAttribute('href', '#icon-home-2-bold');
    await expect(homeIcon).toHaveAttribute('aria-hidden', 'true');

    const desktopBox = await homeIcon.boundingBox();
    expect(desktopBox).not.toBeNull();
    expect(Math.round(desktopBox.width)).toBe(18);
    expect(Math.round(desktopBox.height)).toBe(18);
    await expectRenderedIcon(homeIcon, 'Inicio escritorio');
    await takeEvidence(page, 'icons-home-desktop.png');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload({ waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG['image-analysis']);
    const mobileIcon = page.locator('.app-header-action svg.icon');
    const mobileBox = await mobileIcon.boundingBox();
    expect(mobileBox).not.toBeNull();
    expect(Math.round(mobileBox.width)).toBe(16);
    expect(Math.round(mobileBox.height)).toBe(16);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG.home);

    const gridIcons = page.locator('.home-card__icon .material-symbols-outlined');
    expect(await gridIcons.allTextContents()).toEqual([
      'movie',
      'sensors',
      'image',
      'history',
      'groups',
    ]);
    await expect(page.locator('.home-card__icon svg')).toHaveCount(0);
    const gridSizes = await gridIcons.evaluateAll((icons) =>
      icons.map((icon) => getComputedStyle(icon).fontSize)
    );
    expect(new Set(gridSizes)).toEqual(new Set(['24px']));
    await expectDecorativeIconsHidden(page, 'portada');

    expectNoErrors(errors, 'iconos portada e inicio');
  });

  test('los botones de iniciar usan play-bold de 18px y vienen preparados para stop-bold', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    const cases = [
      { path: '/video-analysis', slug: 'video-analysis', button: '#analyze-btn' },
      { path: '/image-analysis', slug: 'image-analysis', button: '#analyze-btn' },
      { path: '/stream-analysis', slug: 'stream-analysis', button: '#startMonitoring' },
      { path: '/live', slug: 'live', button: '#startBtn' },
    ];

    for (const item of cases) {
      await page.goto(item.path, { waitUntil: 'load' });
      await waitForRouteReady(page, ROUTE_BY_SLUG[item.slug]);

      const icon = page.locator(`${item.button} svg.icon`);
      await expect(icon).toHaveCount(1);
      await expect(icon.locator('use')).toHaveAttribute('href', '#icon-play-bold');
      await expect(icon).toHaveAttribute('aria-hidden', 'true');
      const box = await icon.boundingBox();
      expect(box, `${item.path}: icono visible`).not.toBeNull();
      expect(Math.round(box.width), `${item.path}: ancho del icono`).toBe(18);
      expect(Math.round(box.height), `${item.path}: alto del icono`).toBe(18);
      await expectRenderedIcon(icon, `${item.path}: play`);
      await expectDecorativeIconsHidden(page, `iconos ${item.path}`);
    }

    await page.goto('/live', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG.live);
    const stopIcon = page.locator('#stopBtn svg.icon');
    await expect(stopIcon).toHaveCount(1);
    await expect(stopIcon.locator('use')).toHaveAttribute('href', '#icon-stop-bold');
    await expect(stopIcon).toHaveAttribute('aria-hidden', 'true');

    expectNoErrors(errors, 'iconos de acciones principales');
  });

  test('los dropzones de imagen y video usan upload-bold de 32/36px', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/image-analysis', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG['image-analysis']);

    const imageUpload = page.locator('#dropzone-zone svg.dropzone-upload-icon');
    await expect(imageUpload).toHaveCount(1);
    await expect(imageUpload.locator('use')).toHaveAttribute('href', '#icon-upload-bold');
    await expect(imageUpload).toHaveAttribute('aria-hidden', 'true');
    const imageDesktopBox = await imageUpload.boundingBox();
    expect(imageDesktopBox).not.toBeNull();
    expect(Math.round(imageDesktopBox.width)).toBe(36);
    expect(Math.round(imageDesktopBox.height)).toBe(36);
    await expectRenderedIcon(imageUpload, 'subida de imagen escritorio');
    await expect(page.locator('#dropzone-zone .material-symbols-outlined')).toHaveCount(0);

    await page.goto('/video-analysis', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG['video-analysis']);
    const videoUpload = page.locator('#video-dropzone svg.dropzone-upload-icon');
    await expect(videoUpload).toHaveCount(1);
    await expect(videoUpload.locator('use')).toHaveAttribute('href', '#icon-upload-bold');
    await expect(videoUpload).toHaveAttribute('aria-hidden', 'true');
    const videoBox = await videoUpload.boundingBox();
    expect(videoBox).not.toBeNull();
    expect(Math.round(videoBox.width)).toBe(32);
    expect(Math.round(videoBox.height)).toBe(32);
    await expectRenderedIcon(videoUpload, 'subida de video escritorio');
    await expect(page.locator('#video-dropzone .material-symbols-outlined')).toHaveCount(0);
    await takeEvidence(page, 'icons-upload-video-desktop.png');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/image-analysis', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG['image-analysis']);
    const imageMobileBox = await page
      .locator('#dropzone-zone svg.dropzone-upload-icon')
      .boundingBox();
    expect(imageMobileBox).not.toBeNull();
    expect(Math.round(imageMobileBox.width)).toBe(32);
    expect(Math.round(imageMobileBox.height)).toBe(32);

    await expectDecorativeIconsHidden(page, 'dropzones de carga');
    expectNoErrors(errors, 'iconos de subida');
  });

  test('Procesando usa spinner CSS y al terminar vuelve a play-bold', async ({ page }) => {
    const errors = attachErrorCollectors(page);
    const uploadGate = createGate();

    await page.route('**/analyze-image*', async (route) => {
      await uploadGate.promise;
      await route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ task_id: 'icon-image-task' }),
      });
    });
    await page.route('**/tasks/icon-image-task', (route) =>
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
    await page.locator('#analyze-btn').click();

    await expect(page.locator('#analyze-btn .spinner')).toBeVisible();
    await expect(page.locator('#analyze-btn .material-symbols-outlined')).toHaveCount(0);
    await expect(page.locator('#analyze-btn')).toContainText('Procesando…');

    uploadGate.release();
    await expect(page.locator('#analyze-btn .spinner')).toHaveCount(0, { timeout: 5000 });
    await expect(page.locator('#analyze-btn svg.icon use')).toHaveAttribute(
      'href',
      '#icon-play-bold'
    );
    await expect(page.locator('#analyze-btn')).toContainText('Iniciar análisis');
    await expectRenderedIcon(page.locator('#analyze-btn svg.icon'), 'play tras procesar');
    await expectDecorativeIconsHidden(page, 'botón analizar imagen');

    expectNoErrors(errors, 'spinner de análisis de imagen');
  });

  test('el botón Reproducir del historial usa play-bold de 16px', async ({ page }) => {
    const errors = attachErrorCollectors(page);

    await page.route('**/combined-history*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([HISTORY_VIDEO_ITEM]),
      })
    );

    await page.goto('/logs', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG.logs);

    const playBtn = page.locator('#history-body [aria-label^="Reproducir"]').first();
    await expect(playBtn).toBeVisible();
    await expect(playBtn.locator('svg.icon use')).toHaveAttribute('href', '#icon-play-bold');
    await expect(playBtn.locator('svg.icon')).toHaveAttribute('aria-hidden', 'true');
    const box = await playBtn.locator('svg.icon').boundingBox();
    expect(box).not.toBeNull();
    expect(Math.round(box.width)).toBe(16);
    expect(Math.round(box.height)).toBe(16);
    await expectRenderedIcon(playBtn.locator('svg.icon'), 'Reproducir historial');
    await expectDecorativeIconsHidden(page, 'historial');

    expectNoErrors(errors, 'icono de reproducir en historial');
  });

  test('iconos dinámicos de historial y terminal logs: 16px, aria-hidden y sin "{ }" visible', async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await page.route('**/combined-history*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          HISTORY_VIDEO_ITEM,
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
        ]),
      })
    );
    await page.route('**/api/logs*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          total: 2,
          logs: [
            {
              timestamp: '12:00:00',
              level: 'INFO',
              logger: 'iris.app',
              message: 'Servidor iniciado',
              line: 12,
            },
            {
              timestamp: '12:00:01',
              level: 'WARNING',
              logger: 'iris.model',
              message: 'Modelo pendiente de exportación',
              line: 34,
            },
          ],
        }),
      })
    );

    // Historial: toda acción de fila usa icono de 16px (btn-sm) y aria-hidden.
    await page.goto('/logs', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG.logs);
    await expect(page.locator('#history-body')).toContainText('video_prueba.mp4');

    const historyIcons = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#history-body button')).map((button) => {
        const icon = button.querySelector('.material-symbols-outlined, svg.icon');
        if (!icon) return { label: button.getAttribute('aria-label'), missing: true };
        const style = getComputedStyle(icon);
        const rect = icon.getBoundingClientRect();
        return {
          label: button.getAttribute('aria-label'),
          tag: icon.tagName.toLowerCase(),
          ariaHidden: icon.getAttribute('aria-hidden'),
          fontSize: style.fontSize,
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          use: icon.querySelector('use')?.getAttribute('href') || '',
          ligature: (icon.textContent || '').trim(),
        };
      })
    );
    expect(historyIcons.length).toBeGreaterThan(0);
    for (const icon of historyIcons) {
      expect(icon.missing, `${icon.label}: icono presente`).toBeUndefined();
      expect(icon.ariaHidden, `${icon.label}: aria-hidden`).toBe('true');
      expect(icon.width, `${icon.label}: ancho`).toBe(16);
      expect(icon.height, `${icon.label}: alto`).toBe(16);
      if (icon.tag === 'svg') {
        expect(icon.use).toBe('#icon-play-bold');
      } else {
        expect(icon.fontSize, `${icon.label}: font-size`).toBe('16px');
      }
    }
    await expect(
      page
        .locator('#history-body button[title="Ver JSON"] .material-symbols-outlined')
        .first()
    ).toHaveText('data_object');
    await expect(
      page
        .locator('#history-body button[title="Ver clases"] .material-symbols-outlined')
        .first()
    ).toHaveText('dashboard');
    await expect(
      page
        .locator('#history-body button[title="Eliminar"] .material-symbols-outlined')
        .first()
    ).toHaveText('delete');

    // Terminal logs: el botón JSON de fila muestra solo el icono data_object
    // (sin "{ }" como etiqueta visible), 16px y aria-hidden.
    await page.goto('/terminal-logs', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG['terminal-logs']);
    await expect(page.locator('#logs-body')).toContainText('Servidor iniciado');

    const rowButtons = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#logs-body button')).map((button) => {
        const icon = button.querySelector('.material-symbols-outlined');
        const style = icon ? getComputedStyle(icon) : null;
        const rect = icon ? icon.getBoundingClientRect() : { width: 0, height: 0 };
        return {
          cls: button.className,
          title: button.getAttribute('title'),
          label: button.getAttribute('aria-label'),
          text: button.textContent.trim(),
          visibleText: button.innerText.trim(),
          iconText: icon ? icon.textContent.trim() : '',
          iconHidden: icon ? icon.getAttribute('aria-hidden') : null,
          iconFontSize: style ? style.fontSize : '',
          iconWidth: Math.round(rect.width),
          iconHeight: Math.round(rect.height),
          hasBraces: /[{}]/.test(button.innerText),
        };
      })
    );
    expect(rowButtons.length).toBe(2);
    for (const button of rowButtons) {
      expect(button.cls).toContain('btn-secondary');
      expect(button.cls).toContain('btn-sm');
      expect(button.cls).toContain('btn-icon');
      expect(button.title).toBe('Ver JSON completo');
      expect(button.label).toBe('Ver JSON completo del log');
      expect(button.iconText).toBe('data_object');
      expect(button.iconHidden).toBe('true');
      expect(button.iconFontSize).toBe('16px');
      expect(button.iconWidth).toBe(16);
      expect(button.iconHeight).toBe(16);
      expect(button.text).not.toContain('{');
      expect(button.text).not.toContain('}');
      expect(button.hasBraces, `${button.label}: sin "{ }" visible`).toBe(false);
    }

    // El modal de detalle del log es <dialog> nativo y su cierre es secundario.
    await page.locator('#logs-body button[data-action="json"]').first().click();
    await expect(page.locator('#json-modal')).toBeVisible();
    expect(await page.locator('#json-modal').evaluate((el) => el.tagName)).toBe('DIALOG');
    await expect(page.locator('#json-modal .modal-close')).toHaveAttribute(
      'aria-label',
      'Cerrar detalle del log'
    );
    await expect(
      page.locator('#json-modal .modal-close .material-symbols-outlined')
    ).toHaveAttribute('aria-hidden', 'true');
    await expect(page.locator('#json-modal .modal-dialog__footer button').last()).toHaveClass(
      /btn-secondary btn-sm/
    );
    await expect(page.locator('#copy-json-btn')).toHaveClass(/btn-secondary btn-sm/);
    await expectDecorativeIconsHidden(page, 'terminal logs');
    await page.locator('#json-modal .modal-dialog__footer button').last().click();
    await expect(page.locator('#json-modal')).toBeHidden();

    expectNoErrors(errors, 'iconos dinámicos de historial y terminal');
  });

  test('Contribuidores acredita Solar Icons y la licencia CC BY 4.0', async ({ page }) => {
    await page.goto('/contributors', { waitUntil: 'load' });
    await waitForRouteReady(page, ROUTE_BY_SLUG.contributors);

    await expect(page.locator('main')).toContainText(/Solar Icons/i);
    await expect(page.locator('main')).toContainText(/CC BY 4\.0/i);
    await expect(
      page.locator('main a[href="https://creativecommons.org/licenses/by/4.0/"]')
    ).toHaveCount(1);
  });
});
