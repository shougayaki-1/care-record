import { expect, type Locator, type Page } from '@playwright/test';

/** Enter the normal full record from either responsive report-list presentation. */
export async function openFullReportOriginal(page: Page, entry: Locator, inspectPreview?: (preview: Locator) => Promise<void>) {
  await entry.click();
  // The list's available work width determines whether the original opens
  // beside it. Observe the real destination rather than a viewport guess.
  const original = page.getByRole('region', { name: '提供記録の原本', exact: true });
  await expect.poll(async () => (await original.isVisible()) || new URL(page.url()).pathname.startsWith('/app/record/')).toBe(true);
  if (await original.isVisible()) {
    await inspectPreview?.(original);
    await original.getByRole('button', { name: '全画面で開く', exact: true }).click();
  }
  await expect(page).toHaveURL(url => url.pathname.startsWith('/app/record/') && Boolean(url.searchParams.get('reportId')));
}
