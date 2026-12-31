import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { currentIndex, openApp, speak, startPrompter } from './helpers';

const SCRIPT = 'alpha beta gamma.\ndelta epsilon the zeta.\neta theta iota.';
// alpha0 beta1 gamma.2 br3 delta4 epsilon5 the6 zeta.7 br8 eta9 theta10 iota.11

const enableCommands = (page: Page) =>
  page.evaluate(() => window.__vpTestHooks!.settings.getState().set('voiceCommandsEnabled', true));

test.describe('voice commands', () => {
  test('back, forward and restart work, in short and long forms', async ({ page }) => {
    await openApp(page);
    await startPrompter(page, SCRIPT);
    await enableCommands(page);
    await page.locator('#micButton').click();

    await speak(page, 'go forward'); // interim: confirmed after a short pause
    await expect.poll(() => currentIndex(page)).toBe(4);
    await expect(page.getByTestId('toast').filter({ hasText: 'Next paragraph' })).toBeVisible();
    await speak(page, 'ok');
    await speak(page, 'go to the end', true); // final: immediate
    expect(await currentIndex(page)).toBe(11);
    await speak(page, 'ok');
    await speak(page, 'go back', true);
    expect(await currentIndex(page)).toBe(9);
    await speak(page, 'ok');
    await speak(page, 'go restart', true);
    expect(await currentIndex(page)).toBe(0);
  });

  test('by sentence, and "mirror the text" flips the page', async ({ page }) => {
    await openApp(page);
    await startPrompter(page, 'One two three. Four five six. Seven eight nine.');
    await enableCommands(page);
    await page.locator('#micButton').click();
    await speak(page, 'next sentence', true);
    expect(await currentIndex(page)).toBe(3);
    await expect(page.getByTestId('toast').filter({ hasText: 'Next sentence' })).toBeVisible();
    await speak(page, 'ok');
    await speak(page, 'mirror the text', true);
    await expect(page.getByTestId('toast').filter({ hasText: 'Mirrored' })).toBeVisible();
    const flipped = page.locator('#scrollContainer');
    await expect(flipped).toHaveCSS('transform', 'matrix(1, 0, 0, -1, 0, 0)');
    expect(await currentIndex(page)).toBe(3);
  });

  test('a command phrase inside a longer sentence is speech, not a command', async ({ page }) => {
    await openApp(page);
    await startPrompter(page, SCRIPT);
    await enableCommands(page);
    await page.locator('#micButton').click();
    await page.locator('#w-9').click();
    await speak(page, 'we should go back');
    await speak(page, 'we should go back to basics');
    await page.waitForTimeout(900);
    expect(await currentIndex(page)).toBe(9);
  });

  test('words said before a command do not move the script after it', async ({ page }) => {
    await openApp(page);
    await startPrompter(page, SCRIPT);
    await enableCommands(page);
    await page.locator('#micButton').click();
    await page.locator('#w-9').click();
    await speak(page, 'eta the theta go back', true);
    expect(await currentIndex(page)).toBe(4);
    await speak(page, 'eta the theta go back'); // repeated update of the same utterance
    expect(await currentIndex(page)).toBe(4);
    await speak(page, 'eta the theta go back delta');
    await expect.poll(() => currentIndex(page)).toBe(5);
  });
});

test.describe('mirror mode', () => {
  test('flips on both axes and tapping a word still lands on that word', async ({ page }) => {
    await openApp(page);
    await startPrompter(page, SCRIPT);
    const transform = () =>
      page.locator('#scrollContainer').evaluate((el) => getComputedStyle(el).transform);
    expect(await transform()).toBe('none');
    await page.evaluate(() =>
      window.__vpTestHooks!.settings.getState().set('mirrorVertical', true),
    );
    expect(await transform()).toBe('matrix(1, 0, 0, -1, 0, 0)');
    await page.locator('#w-5').click();
    expect(await currentIndex(page)).toBe(5);

    await page.evaluate(() =>
      window.__vpTestHooks!.settings.getState().set('mirrorHorizontal', true),
    );
    expect(await transform()).toBe('matrix(-1, 0, 0, -1, 0, 0)');
    await page.evaluate(() =>
      window.__vpTestHooks!.settings.getState().set('mirrorVertical', false),
    );
    expect(await transform()).toBe('matrix(-1, 0, 0, 1, 0, 0)');
    await page.locator('#w-10').click();
    expect(await currentIndex(page)).toBe(10);

    // Both toggles are in the panel for everyone; the panel itself is never mirrored.
    await page.locator('#toggleSettingsBtn').click();
    await expect(page.locator('#hMirrorToggle')).toBeChecked();
    await page.locator('label', { has: page.locator('#hMirrorToggle') }).click();
    expect(await transform()).toBe('none');
  });
});

test.describe('settings and the keyboard', () => {
  test('Escape closes the settings right after a control in them was used', async ({ page }) => {
    await openApp(page);
    await startPrompter(page, SCRIPT);
    const panel = page.locator('#settingsPanel');
    const use: Array<() => Promise<unknown>> = [
      () => page.locator('label', { has: page.locator('#mirrorToggle') }).click(),
      () => page.locator('#fontSizeInput').click(),
      () => page.locator('#scrollingModeSelect').selectOption('constant'),
    ];
    for (const change of use) {
      await page.locator('#toggleSettingsBtn').click();
      await expect(panel).toBeVisible();
      await change();
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
      await expect(page.locator('#w-0')).toBeAttached(); // still in the prompter
    }
    await page.keyboard.press('Escape');
    await expect(page.locator('textarea')).toBeVisible();
  });
});

test.describe('languages', () => {
  const cases: Array<[string, string, string]> = [
    ['Greek', 'Καλημέρα σε όλους και ευχαριστώ που είστε σήμερα μαζί μας', 'ltr'],
    ['Arabic', 'صباح الخير للجميع وشكرا لانضمامكم إلينا في اجتماع اليوم', 'rtl'],
    ['Hebrew', 'בוקר טוב לכולם ותודה שהצטרפתם אלינו היום לפגישה', 'rtl'],
    ['Ukrainian', 'Доброго ранку всім і дякую, що ви сьогодні з нами на цій зустрічі', 'ltr'],
    ['Thai', 'สวัสดีตอนเช้าทุกคน ขอบคุณที่มาร่วมประชุมกับเราในวันนี้', 'ltr'],
    [
      'Danish',
      'Hej alle sammen. I dag vil jeg gerne fortælle jer om vores nye produkt, som vi har arbejdet på i flere måneder.',
      'ltr',
    ],
  ];
  for (const [name, text, dir] of cases) {
    test(`auto-detects ${name} and lays the text out ${dir}`, async ({ page }) => {
      await openApp(page);
      // The full detector is a separate chunk; wait for it like a real visitor's first seconds.
      await page.waitForLoadState('networkidle');
      await startPrompter(page, text);
      await page.locator('#toggleSettingsBtn').click();
      await expect(page.getByTestId('settings-language-title')).toHaveText(`Automatic (${name})`);
      await expect(page.locator('#scriptContent')).toHaveCSS('direction', dir);
      await expect(page.getByTestId('toast')).toHaveCount(0);
    });
  }

  test('the menu lists every language and a regional variant can be picked', async ({ page }) => {
    await openApp(page);
    await page.locator('#setupLanguageToggle').click();
    await expect(page.locator('#setupLanguageMenu [role="option"]')).toHaveCount(73);
    await page.locator('#setupLanguageMenu [data-value="pt-BR"]').click();
    await expect(page.getByTestId('setup-language-title')).toHaveText('Portuguese (Brazil)');
    await startPrompter(page, 'Bom dia a todos');
    expect(await page.evaluate(() => window.__vpTestHooks!.speechAdapter!.language)).toBe('pt-BR');
  });
});

test.describe('video mode', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'needs the Chromium fake media device',
  );

  test('going back to the editor mid-recording saves the file and turns the camera off', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['camera', 'microphone']);
    await openApp(page);
    await startPrompter(page);
    await page.locator('#videoModeBtn').click();
    await expect(page.locator('#prompterContainer')).toHaveClass(/vp-video-split/);
    // Android emulation (Pixel 7) shows the microphone-sharing warning first (spec §13).
    const androidModal = page.locator('#androidVideoLimit');
    if (await androidModal.isVisible())
      await androidModal.getByRole('button', { name: 'Got it' }).click();
    await expect(page.locator('#videoPreview')).toHaveJSProperty('paused', false);
    await page.evaluate(() => {
      const v = document.getElementById('videoPreview') as HTMLVideoElement;
      (window as unknown as { __tracks: MediaStreamTrack[] }).__tracks = (
        v.srcObject as MediaStream
      ).getTracks();
    });
    await page.locator('#videoRecordBtn').click();
    await expect(page.locator('#videoRecordingIndicator')).toContainText(/REC 0:0[1-9]/);

    const download = page.waitForEvent('download');
    await page.locator('#resetAppBtn').click();
    await expect(page.locator('#setupScreen')).toBeVisible();
    expect((await download).suggestedFilename()).toMatch(/\.(webm|mp4)$/);
    const states = await page.evaluate(() =>
      (window as unknown as { __tracks: MediaStreamTrack[] }).__tracks.map((t) => t.readyState),
    );
    expect(states.length).toBeGreaterThan(0);
    expect(states.every((s) => s === 'ended')).toBe(true);
    expect(await page.evaluate(() => window.__vpTestHooks!.runtime.getState().recording)).toBe(
      false,
    );
  });

  test('changing a setting in overlay layout keeps the camera visible', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['camera', 'microphone']);
    await openApp(page);
    await startPrompter(page);
    await page.locator('#videoModeBtn').click();
    await expect(page.locator('#prompterContainer')).toHaveClass(/vp-video-split/);
    // Android emulation (Pixel 7) shows the microphone-sharing warning first (spec §13).
    const androidModal = page.locator('#androidVideoLimit');
    if (await androidModal.isVisible())
      await androidModal.getByRole('button', { name: 'Got it' }).click();
    await page.locator('#videoLayoutToggleBtn').click();
    await expect(page.locator('#prompterContainer')).toHaveClass(/vp-video-overlay/);
    await page.evaluate(() => window.__vpTestHooks!.settings.getState().set('fontSize', 50));
    await expect(page.locator('#scriptContent')).toHaveCSS('font-size', '50px');
    expect(await page.locator('#scrollContainer').evaluate((el) => el.style.backgroundColor)).toBe(
      '',
    );
  });
});

test.describe('layout changes', () => {
  test('the current word stays on the active line when the font size or window changes', async ({
    page,
  }) => {
    await openApp(page);
    const long = Array.from({ length: 60 }, (_, i) => `sentence number ${i} goes here.`).join('\n');
    await startPrompter(page, long);
    await page.locator('#w-200').scrollIntoViewIfNeeded();
    await page.locator('#w-200').click();
    const offset = () =>
      page.evaluate(() => {
        const s = document.getElementById('scrollContainer')!;
        const w = document.querySelector<HTMLElement>('.vp-word-current')!;
        return Math.round(
          ((w.getBoundingClientRect().top - s.getBoundingClientRect().top) / s.clientHeight) * 100,
        );
      });
    await expect.poll(offset).toBe(35);
    await page.evaluate(() => window.__vpTestHooks!.settings.getState().set('fontSize', 80));
    await expect.poll(offset).toBe(35);
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: Math.round(size.width * 0.7), height: size.height });
    await expect.poll(offset).toBe(35);
  });
});

test.describe('offline', () => {
  test.use({ serviceWorkers: 'allow' });

  test('after one visit the app loads, detects languages and prompts with no network', async ({
    page,
    context,
  }) => {
    await openApp(page);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.waitForLoadState('networkidle');
    await context.setOffline(true);
    await page.reload();
    await page.waitForFunction(() => !!window.__vpTestHooks);
    await expect(page.getByTestId('script-input')).toBeVisible();
    await startPrompter(
      page,
      'Hej alle sammen. I dag vil jeg gerne fortælle jer om vores nye produkt, som vi har arbejdet på i flere måneder.',
    );
    await expect(page.locator('#w-0')).toHaveClass(/vp-word-current/);
    // Fonts and the language-detection chunk came from the cache too.
    await page.locator('#toggleSettingsBtn').click();
    await expect(page.getByTestId('settings-language-title')).toHaveText('Automatic (Danish)');
    await context.setOffline(false);
  });
});

/** Where a word stands in the prompter, in per cent of its height; the active line is at 35. */
const heightOf = (page: Page, index: number): Promise<number> =>
  page.evaluate((i) => {
    const s = document.getElementById('scrollContainer')!.getBoundingClientRect();
    const w = document.getElementById(`w-${i}`)!.getBoundingClientRect();
    return Math.round(((w.top - s.top) / s.height) * 100);
  }, index);

test.describe('the text on the page', () => {
  const lines = (count: number): string =>
    Array.from({ length: count }, (_, i) => `sentence number ${i} goes here.`).join('\n');

  test('first and last word both reach the active line, wherever that is', async ({ page }) => {
    await openApp(page);
    await startPrompter(page, lines(40)); // five words and a break per line
    const last = 40 * 6 - 2;
    for (const position of [35, 10, 90]) {
      await page.evaluate((p) => {
        window.__vpTestHooks!.settings.getState().set('activeLinePosition', p);
      }, position);
      for (const index of [last, 0]) {
        await page.evaluate((i) => window.__vpTestHooks!.controller()!.setIndex(i), index);
        const away = async (): Promise<number> =>
          Math.abs((await heightOf(page, index)) - position);
        await expect.poll(away, { message: `word ${index} at ${position}` }).toBeLessThanOrEqual(1);
      }
    }
  });

  test('scrolling by hand moves the reading position', async ({ page, isMobile }) => {
    test.skip(isMobile, 'uses the mouse wheel');
    await openApp(page);
    await startPrompter(page, lines(80));
    await page.locator('#micButton').click();
    await speak(page, 'sentence number');
    await expect.poll(() => currentIndex(page)).toBe(2);
    await page.mouse.move(400, 300);
    for (let i = 0; i < 8; i++) {
      await page.mouse.wheel(0, 200);
      await speak(page, 'sentence number 0 goes'); // still talking: must not pull the text back
      await page.waitForTimeout(30);
    }
    await expect.poll(() => currentIndex(page)).toBeGreaterThan(60);
    const index = await currentIndex(page);
    expect(Math.abs((await heightOf(page, index)) - 35)).toBeLessThan(6);
    await page.waitForTimeout(400);
    const words = await page.evaluate(
      (i) =>
        window
          .__vpTestHooks!.controller()!
          .tokens.slice(i, i + 4)
          .filter((t) => !t.skip)
          .map((t) => t.clean),
      index,
    );
    await speak(page, `sentence number 0 goes ${words.join(' ')}`);
    await expect.poll(() => currentIndex(page)).toBeGreaterThan(index + 2);
  });

  test('an English name inside a Hebrew script reads in the right order', async ({ page }) => {
    await openApp(page);
    await startPrompter(page, 'בוקר טוב לכולם ותודה שבאתם אל New York City היום');
    await expect(page.locator('#scriptContent')).toHaveCSS('direction', 'rtl');
    const left = (raw: string): Promise<number> =>
      page.evaluate((text) => {
        const span = [...document.querySelectorAll('#scriptContent span')].find(
          (s) => s.textContent === text,
        )!;
        return span.getBoundingClientRect().left;
      }, raw);
    const sameLine = await page.evaluate(() => {
      const tops = [...document.querySelectorAll('#scriptContent span')]
        .filter((s) => /New|York|City/.test(s.textContent))
        .map((s) => s.getBoundingClientRect().top);
      return new Set(tops).size === 1;
    });
    test.skip(!sameLine, 'the name does not fit on one line here');
    expect(await left('New')).toBeLessThan(await left('York'));
    expect(await left('York')).toBeLessThan(await left('City'));
  });
});

test.describe('leaving and coming back', () => {
  test('text that was never started survives a reload', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('script-input').fill('Two hours of writing, never started.');
    await page.reload();
    await page.waitForFunction(() => !!window.__vpTestHooks);
    await expect(page.getByTestId('script-input')).toHaveValue(
      'Two hours of writing, never started.',
    );
  });

  test("the browser's Back button leaves the prompter, not the app", async ({ page }) => {
    await page.goto('about:blank');
    await openApp(page);
    await startPrompter(page, SCRIPT);
    await page.goBack();
    await expect(page.locator('#setupScreen')).toBeVisible();
    await startPrompter(page);
    await page.locator('#resetAppBtn').click();
    await expect(page.locator('#setupScreen')).toBeVisible();
    await startPrompter(page);
    await expect(page.locator('#prompterContainer')).toBeVisible();
    await page.locator('#resetAppBtn').click();
    await page.goBack();
    await page.waitForURL('about:blank');
  });

  test('a double click on a recent script starts it at the first word', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'uses the mouse');
    await openApp(page);
    await startPrompter(page, Array.from({ length: 300 }, (_, i) => `word${i}`).join(' '));
    await page.locator('#resetAppBtn').click();
    await page.getByTestId('history-card').first().dblclick();
    await expect(page.locator('#prompterContainer')).toBeVisible();
    await page.waitForTimeout(200);
    expect(await currentIndex(page)).toBe(0);
  });

  test('Rotate Screen keeps the controls on the screen', async ({ page }) => {
    await openApp(page);
    await startPrompter(page, SCRIPT);
    for (const rotated of [true, false]) {
      await page.evaluate((r) => {
        window.__vpTestHooks!.settings.getState().set('screenRotated', r);
      }, rotated);
      await expect(page.locator('#micButton')).toBeInViewport({ ratio: 1 });
    }
  });
});
