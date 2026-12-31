import launch from '@gotoprompter/config/launch' with { type: 'json' };
import { expect, test } from '@playwright/test';

test('Mac app available: download page links to the Mac App Store', async ({ page }) => {
  test.skip(!launch.macAvailable, 'Mac app is coming soon (packages/config/launch.json)');
  await page.goto('/download/');
  await expect(
    page.locator('main').getByRole('link', { name: 'Get it on the Mac App Store' }),
  ).toHaveAttribute('href', launch.macAppStoreUrl);
});

test('Mac "coming soon": download page points to the web app', async ({ page }) => {
  test.skip(launch.macAvailable, 'Mac app is available');
  await page.goto('/download/');
  await expect(page.getByRole('heading', { name: 'The Mac app is coming soon' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open the free web app' })).toHaveAttribute(
    'href',
    '/app/',
  );
  await expect(page.getByRole('link', { name: 'Email me when it launches' })).toHaveAttribute(
    'href',
    /^mailto:support@gotoprompter\.app\?subject=Tell%20me%20when%20the%20Mac%20app%20launches/,
  );
});
