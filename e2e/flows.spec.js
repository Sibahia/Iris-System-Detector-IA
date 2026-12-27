// @ts-check
const { test, expect } = require('@playwright/test');
const {
  ROUTES,
  SAMPLE_IMAGE_BUFFER,
  SAMPLE_IMAGE_DATA_URI,
  attachErrorCollectors,
  expectNoErrors,
  waitForRouteReady,
  expectNoHorizontalOverflow,
  expectDecorativeIconsHidden,
  takeEvidence,
} = require('./helpers');

const ROUTE_BY_SLUG = Object.fromEntries(ROUTES.map((r) => [r.slug, r]));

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

const VIDEO_RESULT = {
  total_frames: 30,
  anomaly_frames: 2,
  anomaly_rate: 0.066,
  anomaly_types: { crowd: 1 },
  max_people_detected: 4,
  max_weapons_detected: 0,
  processing_time: 1.2,
  model_name: 'best.pt',
  risk_percentage: 30,
  risk_level: 'medio',
  crowd_threshold: 3,
  class_groups: {
    persons: { count: 10, detected_natives: { person: 10 } },
    weapons: { count: 0 },
  },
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

test('flujo imagen: subir, analizar y ver resultado en escritorio y móvil', async ({
  page,
}) => {
  const errors = attachErrorCollectors(page);

  let imagePolls = 0;
  let uploadHeaders = null;
  await page.route('**/analyze-image*', (route) => {
    uploadHeaders = route.request().headers();
    return route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ task_id: 'image-task-1' }),
    });
  });
  await page.route('**/tasks/image-task-1', async (route) => {
    imagePolls += 1;
    const payload =
      imagePolls === 1
        ? { status: 'processing', progress: 45, result: null }
        : { status: 'completed', progress: 100, result: IMAGE_RESULT };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(payload),
    });
  });

  await page.goto('/image-analysis', { waitUntil: 'load' });
  await waitForRouteReady(page, ROUTE_BY_SLUG['image-analysis']);

  await page.locator('#image-input').setInputFiles({
    name: 'prueba.png',
    mimeType: 'image/png',
    buffer: SAMPLE_IMAGE_BUFFER,
  });
  await expect(page.locator('#dropzone-text')).toContainText('prueba.png');
  await expect(page.locator('#dropzone-zone')).toHaveClass(/has-image/);
  await expect(page.locator('#analyze-btn')).toHaveClass(/btn-primary/);
  await expect(page.locator('#analyze-btn')).toContainText('Iniciar análisis');

  await page.locator('#analyze-btn').click();
  await expect(page.locator('#image-progress')).toBeVisible();
  await expect(page.locator('#image-progress [role="progressbar"]')).toHaveAttribute(
    'aria-valuenow',
    '45'
  );
  await expect(page.locator('#image-progress')).toContainText('Procesando…');
  expect(uploadHeaders && uploadHeaders['x-idempotency-key']).toBeTruthy();
  await expect(page.locator('#results-section')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#result-image')).toBeVisible();
  await expect(page.locator('#metrics-grid')).toContainText('Total detectado');
  await expect(page.locator('#class-cards')).toContainText('persons');
  await expect(page.locator('#status-text')).toContainText('Normal');
  await expect(page.locator('#class-cards .class-cards-grid, #class-cards > div')).toHaveCount(
    3
  );
  await expect(page.locator('#analyze-btn')).toBeEnabled();
  await expect(page.locator('#analyze-btn')).not.toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('#analyze-btn')).toContainText('Iniciar análisis');
  await expect(page.locator('#image-progress')).toBeHidden();

  await expectNoHorizontalOverflow(page, 'resultado imagen escritorio');
  await expectDecorativeIconsHidden(page, 'resultado imagen');
  await takeEvidence(page, 'flow-image-desktop.png');

  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page, 'resultado imagen móvil 390x844');
  await takeEvidence(page, 'flow-image-mobile.png');

  expectNoErrors(errors, 'flujo imagen');
});

test('flujo video: subir, polling de tarea y ver resultado en móvil', async ({
  page,
}) => {
  const errors = attachErrorCollectors(page);

  await page.route('**/analyze-yolo*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ task_id: 'video-task-1' }),
    })
  );
  await page.route('**/tasks/video-task-1', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'completed', result: VIDEO_RESULT }),
    })
  );

  await page.goto('/video-analysis', { waitUntil: 'load' });
  await waitForRouteReady(page, ROUTE_BY_SLUG['video-analysis']);

  await page.locator('#videoFile').setInputFiles({
    name: 'video_prueba.mp4',
    mimeType: 'video/mp4',
    buffer: Buffer.from('fake video content'),
  });
  await expect(page.locator('#fileName')).toContainText('video_prueba.mp4');

  await page.locator('#analyze-btn').click();
  await expect(page.locator('#results')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#metrics')).toContainText('Frames totales');
  await expect(page.locator('#class-cards')).toContainText('persons');

  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page, 'resultado video móvil 390x844');
  await expectDecorativeIconsHidden(page, 'resultado video');
  await takeEvidence(page, 'flow-video-mobile.png');

  expectNoErrors(errors, 'flujo video');
});

test('flujo historial: tabla, modal de cards y modal JSON en móvil', async ({
  page,
}) => {
  const errors = attachErrorCollectors(page);

  await page.route('**/combined-history*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(HISTORY_ITEMS),
    })
  );
  await page.route('**/record-detail/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(RECORD_DETAIL),
    })
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/logs', { waitUntil: 'load' });
  await waitForRouteReady(page, ROUTE_BY_SLUG.logs);

  await expect(page.locator('#history-body')).toContainText('video_prueba.mp4');
  await expect(page.locator('#history-body')).toContainText('imagen_prueba.png');
  await expect(
    page.locator('#history-body [aria-label^="Reproducir"] svg.icon use')
  ).toHaveAttribute('href', '#icon-play-bold');
  await expect(
    page.locator('#history-body [aria-label^="Reproducir"]').first()
  ).toHaveClass(/btn-primary btn-sm/);
  await expect(
    page.locator('#history-body [aria-label="Ver imagen_prueba.png"]')
  ).toHaveClass(/btn-primary btn-sm/);
  await expect(
    page.locator('#history-body [title="Ver JSON"]').first()
  ).toHaveClass(/btn-secondary btn-sm btn-icon/);
  await expect(
    page.locator('#history-body [title="Ver clases"]').first()
  ).toHaveClass(/btn-secondary btn-sm btn-icon/);
  await expect(
    page.locator('#history-body [title="Ver clases"]').first()
  ).toHaveAttribute('aria-label', 'Ver clases de video_prueba.mp4');
  await expect(
    page.locator('#history-body [title="Eliminar"]').first()
  ).toHaveClass(/btn-danger-soft btn-sm btn-icon/);
  await expectNoHorizontalOverflow(page, 'historial móvil');

  await page.locator('#history-body [title="Ver clases"]').first().click();
  await expect(page.locator('#cards-detail-modal')).toBeVisible();
  await expect(page.locator('#cards-detail-content')).toContainText('persons');
  await expect(page.locator('#cards-detail-content .modal-cards-grid')).toBeVisible();
  const toggle = page.locator('#cards-view-toggle');
  const groupedBtn = page.locator('#view-grouped-btn');
  const individualBtn = page.locator('#view-individual-btn');
  await expect(toggle).toHaveAttribute('role', 'group');
  await expect(toggle).toHaveAttribute('aria-label', 'Vista de clases');
  await expect(toggle).toHaveAttribute('aria-controls', 'cards-detail-content');
  await expect(groupedBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(individualBtn).toHaveAttribute('aria-pressed', 'false');
  await expect(groupedBtn).toHaveClass(/btn-secondary btn-sm btn-toggle/);
  await expect(individualBtn).toHaveClass(/btn-secondary btn-sm btn-toggle/);
  await expectDecorativeIconsHidden(page, 'modal cards historial');
  const modalColumns = await page
    .locator('#cards-detail-content .modal-cards-grid')
    .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
  expect(modalColumns).toBe(1);

  // El toggle cambia aria-pressed sin intercambiar clases btn-primary/btn-secondary.
  await individualBtn.click();
  await expect(groupedBtn).toHaveAttribute('aria-pressed', 'false');
  await expect(individualBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(groupedBtn).toHaveClass(/btn-secondary btn-sm btn-toggle/);
  await expect(individualBtn).toHaveClass(/btn-secondary btn-sm btn-toggle/);
  await expect(groupedBtn).not.toHaveClass(/btn-primary/);
  await expect(individualBtn).not.toHaveClass(/btn-primary/);
  await expect(page.locator('#cards-detail-content')).toContainText('knife');
  await expect(
    page.locator('#cards-detail-content .modal-cards-grid > *')
  ).toHaveCount(3);
  await expectNoHorizontalOverflow(page, 'modal cards móvil');
  await takeEvidence(page, 'flow-history-cards-modal-mobile.png');

  await page
    .locator('#cards-detail-modal button:has-text("Cerrar")')
    .click();
  await page.locator('#history-body [title="Ver JSON"]').first().click();
  await expect(page.locator('#json-detail-modal')).toBeVisible();
  await expect(page.locator('#json-detail-content')).toContainText('class_groups');
  await expectNoHorizontalOverflow(page, 'modal JSON móvil');
  await takeEvidence(page, 'flow-history-json-modal-mobile.png');

  expectNoErrors(errors, 'flujo historial');
});

test('flujo live: iniciar, ver estado y detener sin cámara física', async ({
  page,
}) => {
  const errors = attachErrorCollectors(page);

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
  await page.route('**/live/status/main', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        fps: 15,
        person_count: 3,
        model_name: 'best.pt',
        class_counts: { person: 3, car: 1 },
        is_anomaly: false,
      }),
    })
  );
  await page.route('**/live/feed/main*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: SAMPLE_IMAGE_BUFFER,
    })
  );

  await page.goto('/stream-analysis', { waitUntil: 'load' });
  await waitForRouteReady(page, ROUTE_BY_SLUG['stream-analysis']);

  await page.locator('#startMonitoring').click();
  await expect(page.locator('#startMonitoring')).toContainText(/Detener monitoreo/i);
  await expect(page.locator('#startMonitoring')).toHaveClass(/btn-danger/);
  await expect(page.locator('#startMonitoring')).not.toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('#startMonitoring svg.icon use')).toHaveAttribute(
    'href',
    '#icon-stop-bold'
  );
  await expect(page.locator('#streamCanvas img')).toBeVisible();
  await expect(page.locator('#metric-people')).toHaveText('3', { timeout: 10_000 });
  await expect(page.locator('#class-metrics')).toContainText('person');
  await expect(page.locator('#class-metrics')).toContainText('car');
  await expectDecorativeIconsHidden(page, 'flujo stream');

  await expectNoHorizontalOverflow(page, 'live escritorio');
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page, 'live móvil 390x844');
  await takeEvidence(page, 'flow-live-mobile.png');

  await page.locator('#startMonitoring').click();
  await expect(page.locator('#startMonitoring')).toContainText(/Iniciar monitoreo/i);
  await expect(page.locator('#startMonitoring')).toHaveClass(/btn-primary/);
  await expect(page.locator('#startMonitoring svg.icon use')).toHaveAttribute(
    'href',
    '#icon-play-bold'
  );

  expectNoErrors(errors, 'flujo live');
});

test('flujo live legado (/live): iniciar, ver señal y detener', async ({
  page,
}) => {
  const errors = attachErrorCollectors(page);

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
  await page.route('**/live/status/main', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        fps: 12,
        person_count: 2,
        vehicle_count: 1,
        is_anomaly: false,
      }),
    })
  );
  await page.route('**/live/feed/main*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: SAMPLE_IMAGE_BUFFER,
    })
  );

  await page.goto('/live', { waitUntil: 'load' });
  await waitForRouteReady(page, ROUTE_BY_SLUG.live);

  await page.locator('#startBtn').click();
  await expect(page.locator('#stopBtn')).toBeVisible();
  await expect(page.locator('#stopBtn svg.icon use')).toHaveAttribute(
    'href',
    '#icon-stop-bold'
  );
  await expect(page.locator('#stream-img')).toBeVisible();
  await expect(page.locator('#status-text')).toHaveText('EN VIVO');
  await expect(page.locator('#stat-fps')).toHaveText('12');

  await expectNoHorizontalOverflow(page, 'live legado escritorio');
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page, 'live legado móvil');
  await takeEvidence(page, 'flow-live-legacy-mobile.png');

  await page.locator('#stopBtn').click();
  await expect(page.locator('#startBtn')).toBeVisible();
  await expect(page.locator('#placeholder')).toBeVisible();
  await expect(page.locator('#status-text')).toHaveText('DESCONECTADO');

  expectNoErrors(errors, 'flujo live legado');
});

test('flujo live: error de apertura de cámara se muestra al usuario', async ({
  page,
}) => {
  const errors = attachErrorCollectors(page);

  await page.route('**/live/start', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: false,
        message: 'No se pudo abrir la cámara',
      }),
    })
  );

  await page.goto('/stream-analysis', { waitUntil: 'load' });
  await waitForRouteReady(page, ROUTE_BY_SLUG['stream-analysis']);
  await page.locator('#startMonitoring').click();

  await expect(page.locator('#stream-error-message')).toBeVisible();
  await expect(page.locator('#stream-error-message')).toContainText(
    'No se pudo abrir la cámara'
  );
  await expect(page.locator('#startMonitoring')).toContainText(/Iniciar monitoreo/i);
  await expect(page.locator('#startMonitoring')).toBeEnabled();
  expect(errors.page).toEqual([]);
});
