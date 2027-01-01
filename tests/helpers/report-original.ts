import { expect, type Locator, type Page } from '@playwright/test';

/** Enter the normal full record from either responsive report-list presentation. */
export async function openFullReportOriginal(page: Page, entry: Locator) {
  await entry.click();
  // At a wide viewport the same row first opens an authorized read-only
  // original in the workbench. Tests that need the editor or its URL must use
  // the actual full-page action rather than bypass that user-facing route.
  if (await page.evaluate(() => window.matchMedia('(min-width: 88rem)').matches)) {
    const original = page.getByRole('region', { name: '提供記録の原本', exact: true });
    await expect(original).toBeVisible();
    await original.getByRole('button', { name: '全画面で開く', exact: true }).click();
  }
  await expect(page).toHaveURL(url => url.pathname.startsWith('/app/record/') && Boolean(url.searchParams.get('reportId')));
}
