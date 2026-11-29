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

    // Verify airframe projected bounds are fully inside the portrait viewport for EVERY exterior camera preset
    for (const preset of ['three-quarter', 'front', 'top', 'side', 'rear'] as const) {
      await page.evaluate((p) => {
        const dbg = (window as unknown as { __f22debug: { setCameraPreset: (x: string) => void } })
          .__f22debug;
        dbg.setCameraPreset(p);
      }, preset);
      await page.waitForTimeout(750);
      const cov = await page.evaluate(() => {
        const dbg = (
          window as unknown as {
            __f22debug: {
              getAirframeViewportCoverage: () => {
                fullyInside: boolean;
                minSx: number;
                maxSx: number;
                minSy: number;
                maxSy: number;
                width: number;
                height: number;
              } | null;
            };
          }
        ).__f22debug;
        return dbg.getAirframeViewportCoverage();
      });
      expect(cov, `Missing coverage for preset ${preset}`).not.toBeNull();
      expect(
        cov!.fullyInside,
        `Preset ${preset} clipped on ${testInfo.project.name}: [${cov!.minSx.toFixed(0)}..${cov!.maxSx.toFixed(0)}] x [${cov!.minSy.toFixed(0)}..${cov!.maxSy.toFixed(0)}] in ${cov!.width}x${cov!.height}`
      ).toBe(true);

      if (preset === 'side') {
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
      }
    }

    // One screenshot per mode on iPhone 13 for v1.3.4 regression sweep
    if (testInfo.project.name === 'iphone-13') {
      await page.getByTestId('mobile-mode-cockpit').click();
      await page.waitForTimeout(700);
      await savePhaseScreenshot(page, 'docs/screenshots/v1.3/mobile-iphone-13-cockpit.png');

      await page.getByTestId('mobile-mode-weapons').click();
      await page.waitForTimeout(750);
      await savePhaseScreenshot(page, 'docs/screenshots/v1.3/mobile-iphone-13-weapons.png');

      await page.getByTestId('mobile-mode-engines').click();
      await page.evaluate(() => {
        const dbg = (
          window as unknown as {
            __f22debug: { setEnginePreset: (p: string) => void; setCameraPreset: (p: string) => void };
          }
        ).__f22debug;
        dbg.setEnginePreset('ab');
        dbg.setCameraPreset('rear');
      });
      await page.waitForTimeout(750);
      await savePhaseScreenshot(page, 'docs/screenshots/v1.3/mobile-iphone-13-engines-ab.png');
    }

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
