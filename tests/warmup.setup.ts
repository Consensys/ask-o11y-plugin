import { test as setup, expect } from '@playwright/test';
import pluginJson from '../src/plugin.json';

// The first page load and plugin API call after a fresh Grafana start can exceed
// the 30s test timeout; pay that cost once here with a generous budget.
setup('warm up Grafana and the plugin', async ({ page }) => {
  setup.setTimeout(180_000);

  await expect(async () => {
    await page.goto(`/a/${pluginJson.id}/`, { timeout: 60_000 });
    await page.waitForFunction(() => Boolean((window as { grafanaBootData?: unknown }).grafanaBootData), null, {
      timeout: 30_000,
    });
  }).toPass({ timeout: 150_000 });

  const res = await page.request.get(`/api/plugins/${pluginJson.id}/resources/api/sessions`, { timeout: 60_000 });
  expect(res.status()).toBeLessThan(500);
});
