import type { Page } from '@playwright/test';

export async function chooseView(page: Page, mode: string): Promise<void> {
  const button = page.locator(`.segmented [data-view="${mode}"]`);
  if (await button.isVisible()) await button.click();
  else {
    await page.locator('[data-action=views]').click();
    await page.locator(`#view-dialog [data-view="${mode}"]`).click();
  }
}

export async function openSettings(page: Page): Promise<void> {
  const button = page.locator('.desktop-actions [data-action=settings]');
  if (await button.isVisible()) await button.click();
  else {
    await page.locator('[data-action=tools]').click();
    await page.locator('#tools-dialog [data-action=settings]').click();
  }
}

export async function openFiltersTab(page: Page): Promise<void> {
  const tab = page.locator('[data-sidebar-tab=filters]');
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
}
