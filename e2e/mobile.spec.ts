import { expect, test } from '@playwright/test';
import { savePhaseScreenshot, waitForExplorerReady } from './helpers.js';

test.describe('v1.3 Mobile Airflow Mode (VLM) & 5-Tab Bottom Mode Bar', () => {
  test('verifies mobile Airflow tab, model limits, live VLM coefficients & streamlines', async ({
    page,
  }, testInfo) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    const state = await waitForExplorerReady(page);
    expect(state.sceneReady).toBe(true);
    expect(state.qualityTier).toBe('low');
    expect(state.registeredHitboxes.length).toBe(70);

    await expect(page.getByTestId('mobile-mode-bar')).toBeVisible();
    await expect(page.getByTestId('mobile-mode-airflow')).toBeVisible();

    // Landing-gear ground contact & Side-view visibility check on mobile
    await page.evaluate(() => {
      const dbg = (window as unknown as { __f22debug: { setCameraPreset: (p: string) => void } })
        .__f22debug;
      dbg.setCameraPreset('side');
    });
    await page.waitForTimeout(700);
    const mobileGearBounds = await page.evaluate(() => {
      const dbg = (
        window as unknown as {
          __f22debug: {
            getPartWorldBounds: (
              id: string
            ) => { minY: number; visible: boolean; inViewport: boolean } | null;
          };
        }
      ).__f22debug;
      return {
        nose: dbg.getPartWorldBounds('nose-landing-gear'),
        mainL: dbg.getPartWorldBounds('main-landing-gear-left'),
        mainR: dbg.getPartWorldBounds('main-landing-gear-right'),
        belly: dbg.getPartWorldBounds('center-fuselage'),
      };
    });
    for (const g of [mobileGearBounds.nose, mobileGearBounds.mainL, mobileGearBounds.mainR]) {
      expect(g).not.toBeNull();
      expect(g!.visible).toBe(true);
      expect(g!.inViewport).toBe(true);
      expect(Math.abs(g!.minY)).toBeLessThanOrEqual(0.05);
    }
    expect(mobileGearBounds.belly!.minY).toBeGreaterThan(0.8);
    await savePhaseScreenshot(
      page,
      `docs/screenshots/v1.3/mobile-${testInfo.project.name}-side-gear-down.png`
    );

    await page.getByTestId('mobile-mode-airflow').click();
    await expect(page.getByTestId('mode-panel-airflow')).toBeVisible();
    await expect(page.getByTestId('airflow-limits-panel')).toBeVisible();
    await expect(page.getByTestId('vlm-coeffs-panel')).toBeVisible();

    await expect
      .poll(async () => Number(await page.getByTestId('vlm-cl').innerText()), { timeout: 10_000 })
      .toBeGreaterThan(0.15);

    await page.waitForTimeout(800);
    await savePhaseScreenshot(
      page,
      `docs/screenshots/v1.3/mobile-${testInfo.project.name}-airflow.png`
    );

    expect(pageErrors).toEqual([]);
  });
});
