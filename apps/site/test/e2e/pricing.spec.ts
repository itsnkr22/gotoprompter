import launch from '@gotoprompter/config/launch' with { type: 'json' };
import { expect, test } from '@playwright/test';

test('Mac app available: every plan opens the Mac App Store', async ({ page }) => {
  test.skip(!launch.macAvailable, 'Mac app is coming soon (packages/config/launch.json)');
  await page.goto('/pricing/');
  const links = page.locator('.plan .cta a');
  await expect(links).toHaveCount(3);
  for (const link of await links.all())
    await expect(link).toHaveAttribute('href', launch.macAppStoreUrl);
});

test('Mac "coming soon": pricing shows planned plans with nothing to buy', async ({ page }) => {
  test.skip(launch.macAvailable, 'Mac app is available');
  await page.goto('/pricing/');
  await expect(page.getByRole('heading', { name: 'Planned Mac app pricing' })).toBeVisible();
  await expect(page.locator('.plan .cta a')).toHaveCount(0);
  await expect(page.locator('.plan .soon')).toHaveCount(3);
});
