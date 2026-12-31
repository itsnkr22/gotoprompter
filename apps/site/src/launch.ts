// Launch switches (packages/config/launch.json). While the Mac app is not available the site sells
// nothing and offers no download: Mac pages say "coming soon" and point to the free web app. Once it
// is, every Mac CTA opens the Mac App Store, which also handles payment, refunds and updates.
import launch from '@gotoprompter/config/launch' with { type: 'json' };
import { SUPPORT_EMAIL } from './brand';

export const MAC_AVAILABLE: boolean = launch.macAvailable;

/** The app's page on the Mac App Store; empty until launch. */
export const MAC_APP_STORE_URL: string = launch.macAppStoreUrl;

if (MAC_AVAILABLE && !/^https:\/\/apps\.apple\.com\/.*\bid\d+/.test(MAC_APP_STORE_URL))
  throw new Error(
    'packages/config/launch.json: macAvailable is true but macAppStoreUrl is not an https://apps.apple.com/…/id… link',
  );

export const MAC_STORE_LABEL = 'Get it on the Mac App Store';

/** "Email me at launch" — no waitlist service, just a pre-filled email to the support inbox. */
export const MAC_NOTIFY_HREF = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
  'Tell me when the Mac app launches',
)}`;

export const MAC_NOTIFY_LABEL = 'Email me when it launches';
export const MAC_SOON_LABEL = 'Mac app — coming soon';
