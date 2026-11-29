import fs from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';

export interface ExplorerDebugState {
  sceneReady: boolean;
  qualityTier: 'low' | 'med' | 'high';
  soundMuted: boolean;
  selectedPartId: string | null;
  showInspector: boolean;
  bottomSheetHeightPx: number;
  rightDrawerWidthPx: number;
  mobileControlsHidden: boolean;
  registeredHitboxes: string[];
}

export async function waitForExplorerReady(
  page: Page,
  navigate = true
): Promise<ExplorerDebugState> {
  if (navigate) {
    await page.goto('/');
  }
  await page.waitForFunction(
    () => {
      const dbg = (
        window as unknown as {
          __f22debug?: { getState: () => ExplorerDebugState };
        }
      ).__f22debug;
      const st = dbg?.getState();
      return Boolean(st && st.sceneReady && st.registeredHitboxes.length >= 70);
    },
    { timeout: 30_000 }
  );
  // Let R3F render a couple of frames so canvas & controls settle
  await page.waitForTimeout(350);
  return page.evaluate(() => {
    const dbg = (
      window as unknown as { __f22debug: { getState: () => ExplorerDebugState } }
    ).__f22debug;
    return dbg.getState();
  });
}

export async function assertNoElementOverlap(
  page: Page,
  selectorA: string,
  selectorB: string
): Promise<void> {
  const boxA = await page.locator(selectorA).boundingBox();
  const boxB = await page.locator(selectorB).boundingBox();
  expect(boxA, `Missing element ${selectorA}`).not.toBeNull();
  expect(boxB, `Missing element ${selectorB}`).not.toBeNull();
  const a = boxA!;
  const b = boxB!;
  const overlaps =
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y;
  expect(
    overlaps,
    `Elements ${selectorA} and ${selectorB} unexpectedly overlap`
  ).toBe(false);
}

export async function assertSingleActiveModeTab(
  page: Page,
  expectedModeId: 'explore' | 'cockpit' | 'weapons' | 'engines' | 'airflow'
): Promise<void> {
  // Move mouse to neutral corner so hover state cannot visually masquerade as active
  await page.mouse.move(10, 10);
  // Wait for the 140ms CSS background transition to finish (generous timeout for 2-vCPU SwiftShader CI)
  await expect
    .poll(
      async () =>
        page.evaluate((id) => {
          const el = document.querySelector<HTMLButtonElement>(`[data-testid="mode-${id}"]`);
          return el ? getComputedStyle(el).backgroundColor : '';
        }, expectedModeId),
      { timeout: 10_000 }
    )
    .toBe('rgb(2, 132, 199)');

  const tabStates = await page.evaluate(() => {
    const tabs = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-testid="mode-switcher"] [role="tab"]')
    );
    return tabs.map((el) => ({
      testId: el.dataset.testid ?? '',
      ariaSelected: el.getAttribute('aria-selected'),
      hasActiveClass: el.classList.contains('active'),
      bg: getComputedStyle(el).backgroundColor,
    }));
  });
  expect(tabStates.length).toBe(5);
  const selected = tabStates.filter((t) => t.ariaSelected === 'true');
  const active = tabStates.filter((t) => t.hasActiveClass);
  expect(selected.length).toBe(1);
  expect(active.length).toBe(1);
  expect(selected[0]!.testId).toBe(`mode-${expectedModeId}`);
  expect(active[0]!.testId).toBe(`mode-${expectedModeId}`);
  expect(active[0]!.bg).toBe('rgb(2, 132, 199)');
  for (const other of tabStates) {
    if (other.testId !== `mode-${expectedModeId}`) {
      expect(other.bg).not.toBe('rgb(2, 132, 199)');
    }
  }
}

export async function savePhaseScreenshot(
  page: Page,
  relPath: string
): Promise<void> {
  if (process.env.CI) return;
  await page.mouse.move(10, 10);
  const fullPath = path.resolve(process.cwd(), relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  await page.screenshot({ path: fullPath });
}
