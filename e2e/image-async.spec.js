// @ts-check
const { test, expect } = require('@playwright/test');
const {
  ROUTES,
  SAMPLE_IMAGE_BUFFER,
  SAMPLE_IMAGE_DATA_URI,
  waitForRouteReady,
  expectNoHorizontalOverflow,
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

async function openImagePage(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/image-analysis', { waitUntil: 'load' });
  await waitForRouteReady(page, ROUTE_BY_SLUG['image-analysis']);
  await page.locator('#image-input').setInputFiles({
    name: 'prueba.png',
    mimeType: 'image/png',
    buffer: SAMPLE_IMAGE_BUFFER,
  });
}

test('imagen asíncrona: 202, reintento de polling transitorio y progreso hasta resultado', async ({
  page,
}) => {
  let uploadHeaders = null;
  let polls = 0;

  await page.route('**/analyze-image*', (route) => {
    uploadHeaders = route.request().headers();
    return route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ task_id: 'img-retry-1' }),
    });
  });
  await page.route('**/tasks/img-retry-1', async (route) => {
    polls += 1;
    if (polls === 1) {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'proxy temporal' }),
      });
      return;
    }
    if (polls <= 3) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ status: 'processing', progress: 60, result: null }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'completed', progress: 100, result: IMAGE_RESULT }),
    });
  });

  await openImagePage(page);
  await page.locator('#analyze-btn').click();

  expect(uploadHeaders && uploadHeaders['x-idempotency-key']).toBeTruthy();
  await expect(page.locator('#image-progress')).toBeVisible();
  await expect(page.locator('#image-progress [role="progressbar"]')).toHaveAttribute(
    'aria-valuenow',
    '60'
  );
  await expect(page.locator('#image-progress')).toContainText('Procesando…');
  await expect(page.locator('#results-section')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#image-progress')).toBeHidden();
  await expect(page.locator('#analyze-btn')).toBeEnabled();
  await expect(page.locator('#analyze-btn')).not.toHaveAttribute('aria-busy', 'true');
  expect(polls).toBeGreaterThanOrEqual(4);
  await expectNoHorizontalOverflow(page, 'flujo imagen asíncrona móvil');
});

test('imagen asíncrona: 502 no JSON muestra un mensaje útil y restaura el botón', async ({ page }) => {
  await page.route('**/analyze-image*', (route) =>
    route.fulfill({
      status: 502,
      contentType: 'text/html',
      body: '<html><body><h1>502 Bad Gateway</h1></body></html>',
    })
  );

  await openImagePage(page);
  await page.locator('#analyze-btn').click();

  await expect(page.locator('#error-message')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#error-message')).toContainText('502');
  await expect(page.locator('#error-message')).toContainText('no respondió correctamente');
  await expect(page.locator('#image-progress')).toBeHidden();
  await expect(page.locator('#analyze-btn')).toBeEnabled();
  await expect(page.locator('#analyze-btn')).not.toHaveAttribute('aria-busy', 'true');
});

test('imagen asíncrona: una tarea failed detiene el polling y muestra el error', async ({ page }) => {
  await page.route('**/analyze-image*', (route) =>
    route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ task_id: 'img-failed-1' }),
    })
  );
  await page.route('**/tasks/img-failed-1', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'failed',
        progress: 0,
        result: null,
        error: 'No se pudo procesar la imagen',
      }),
    })
  );

  await openImagePage(page);
  await page.locator('#analyze-btn').click();

  await expect(page.locator('#error-message')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#error-message')).toContainText('No se pudo procesar la imagen');
  await expect(page.locator('#image-progress')).toBeHidden();
  await expect(page.locator('#analyze-btn')).toBeEnabled();
});

test('imagen asíncrona: un 404 en el polling se detiene sin reintentos infinitos', async ({
  page,
}) => {
  let polls = 0;
  await page.route('**/analyze-image*', (route) =>
    route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ task_id: 'img-missing-1' }),
    })
  );
  await page.route('**/tasks/img-missing-1', async (route) => {
    polls += 1;
    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ detail: 'Tarea no encontrada' }),
    });
  });

  await openImagePage(page);
  await page.locator('#analyze-btn').click();

  await expect(page.locator('#error-message')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#error-message')).toContainText('ya no está disponible');
  await page.waitForTimeout(1400);
  expect(polls).toBe(1);
  await expect(page.locator('#image-progress')).toBeHidden();
  await expect(page.locator('#analyze-btn')).toBeEnabled();
});

test('imagen asíncrona: pausa el polling con la pestaña oculta y lo reanuda al volver', async ({
  page,
}) => {
  let polls = 0;
  await page.route('**/analyze-image*', (route) =>
    route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ task_id: 'img-hidden-1' }),
    })
  );
  await page.route('**/tasks/img-hidden-1', async (route) => {
    polls += 1;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'completed', progress: 100, result: IMAGE_RESULT }),
    });
  });

  await openImagePage(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.locator('#analyze-btn').click();

  await expect(page.locator('#image-progress')).toBeVisible();
  await page.waitForTimeout(800);
  expect(polls).toBe(0);
  await expect(page.locator('#analyze-btn')).toBeDisabled();

  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });

  await expect(page.locator('#results-section')).toBeVisible({ timeout: 10_000 });
  expect(polls).toBe(1);
  await expect(page.locator('#image-progress')).toBeHidden();
  await expect(page.locator('#analyze-btn')).toBeEnabled();
});
