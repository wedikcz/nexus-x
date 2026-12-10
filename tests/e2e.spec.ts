import { expect, test } from '@playwright/test';

const ROUTES = [
  '/',
  '/mise',
  '/boardroom',
  '/vyzkum',
  '/studio',
  '/agenti',
  '/knihovna',
  '/dokumentace',
  '/nastaveni',
];

test('all 9 routes load without console errors or API 404s', async ({ page }) => {
  const consoleErrors: string[] = [];
  const failedRequests: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('response', (res) => {
    if (res.url().includes('/api/') && res.status() === 404) {
      failedRequests.push(`${res.status()} ${res.url()}`);
    }
  });

  for (const route of ROUTES) {
    await page.goto(`http://localhost:3000${route}`);
    await expect(page.locator('main')).toBeVisible();
  }

  expect(consoleErrors).toEqual([]);
  expect(failedRequests).toEqual([]);
});

test('bridge rejects unsigned envelope and accepts Ed25519 signed envelope', async ({ request }) => {
  const unsigned = await request.post('http://localhost:3000/api/bridge', {
    data: {
      id: 'e2e_bad',
      from: 'orchestrator',
      to: 'appsec-sentinel',
      intent: 'delegate',
      payload: {},
      createdAt: new Date().toISOString(),
      signature: '',
    },
  });
  expect(unsigned.status()).toBe(422);

  const signed = await (
    await request.post('http://localhost:3000/api/bridge/sign-sample', {
      data: {
        from: 'orchestrator',
        to: 'appsec-sentinel',
        intent: 'delegate',
        payload: { e2e: true },
      },
    })
  ).json();

  const accepted = await request.post('http://localhost:3000/api/bridge', { data: signed });
  expect(accepted.status()).toBe(202);
});
