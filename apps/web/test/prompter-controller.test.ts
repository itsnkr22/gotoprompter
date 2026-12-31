import { tokenize } from '@gotoprompter/prompter-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HAND_SETTLE_MS } from '../src/prompter/hand-scroll';
import { PrompterController } from '../src/prompter/prompter-controller';
import { COMMAND_CONFIRM_MS } from '../src/prompter/voice-command-gate';
import { DEMO_SCRIPT } from '../src/script/demo-script';
import { DEFAULT_SETTINGS } from '../src/state/settings';
import type { Settings } from '../src/state/settings';

function setup(script: string, overrides: Partial<Settings> = {}) {
  const container = document.createElement('div');
  const scrollEl = document.createElement('div');
  Object.defineProperty(scrollEl, 'clientHeight', { value: 600 });
  scrollEl.appendChild(container);
  document.body.appendChild(scrollEl);
  const settings = { ...DEFAULT_SETTINGS, ...overrides };
  const onIndexChange = vi.fn();
  const onCommand = vi.fn();
  const c = new PrompterController({
    container,
    scrollEl,
    getSettings: () => settings,
    onIndexChange,
    onCommand,
  });
  c.load(tokenize(script, { preserveFormatting: true }));
  return { c, container, scrollEl, settings, onIndexChange, onCommand };
}

const word = (c: PrompterController): string => c.tokens[c.index]?.raw ?? '(end)';

/** The recogniser reports a sentence word by word, each step twice, and then as final. */
function say(c: PrompterController, sentence: string, msPerWord = 200): void {
  const words = sentence.split(/\s+/);
  c.beginUtterance();
  for (let i = 1; i <= words.length; i++) {
    c.feedTranscript(words.slice(0, i).join(' '));
    vi.advanceTimersByTime(msPerWord / 2);
    c.feedTranscript(words.slice(0, i).join(' '));
    vi.advanceTimersByTime(msPerWord / 2);
  }
  c.feedTranscript(sentence, true);
  vi.advanceTimersByTime(600);
}

describe('PrompterController', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('renders spans with the right classes', () => {
    const { container } = setup('Hello [note] world\n🛑');
    const spans = container.querySelectorAll('span');
    expect(spans[0]!.className).toBe('vp-word vp-word-current');
    expect(spans[1]!.className).toBe('vp-word vp-note');
    expect(spans[2]!.className).toBe('vp-word vp-word-future');
    expect(spans[3]!.className).toBe('vp-break');
    expect(spans[4]!.className).toBe('vp-word vp-note');
  });

  it('starts at the first speakable token and reports index changes', () => {
    const { c, onIndexChange } = setup('[intro] one two');
    expect(c.index).toBe(1);
    expect(onIndexChange).toHaveBeenLastCalledWith(1);
  });

  it('setIndex clamps, skips notes, and touches only the changed range', () => {
    const { c, container } = setup('a b c d e');
    const spans = Array.from(container.querySelectorAll('span'));
    c.setIndex(3);
    expect(spans.map((s) => s.className.replace('vp-word ', ''))).toEqual([
      'vp-word-past',
      'vp-word-past',
      'vp-word-past',
      'vp-word-current',
      'vp-word-future',
    ]);
    c.setIndex(99);
    expect(c.index).toBe(4);
    c.setIndex(-1);
    expect(c.index).toBe(0);
  });

  it('tap on a word moves the index; taps on notes are ignored', () => {
    const { c, container } = setup('a [x] b c');
    container.querySelector<HTMLElement>('#w-3')!.click();
    expect(c.index).toBe(3);
    container.querySelector<HTMLElement>('#w-1')!.click();
    expect(c.index).toBe(3);
  });

  it('scrollToCurrent uses the active-line formula without animation', () => {
    const { c, container, scrollEl } = setup('a b c', {
      activeLinePosition: 35,
      smoothAnimations: false,
    });
    const span = container.querySelector<HTMLElement>('#w-2')!;
    Object.defineProperty(span, 'offsetTop', { value: 1000 });
    c.setIndex(2);
    expect(scrollEl.scrollTop).toBe(1000 - 600 * 0.35);
  });

  it('feedTranscript advances, routes commands when enabled, and navigates paragraphs', () => {
    const { c, settings } = setup('one two three.\nfour five six.');
    expect(c.feedTranscript('one')).toEqual({ type: 'near', index: 1 });
    settings.voiceCommandsEnabled = true;
    expect(c.feedTranscript('go next', true)).toEqual({ command: 'go next' });
    expect(c.index).toBe(4);
    c.navigateParagraph(-1);
    expect(c.index).toBe(0);
    c.step(1);
    expect(c.index).toBe(1);
    c.restart();
    expect(c.index).toBe(0);
  });

  describe('voice commands', () => {
    const SCRIPT = 'alpha beta gamma.\ndelta epsilon the zeta.\neta theta iota.';
    // alpha0 beta1 gamma.2 br3 delta4 epsilon5 the6 zeta.7 br8 eta9 theta10 iota.11
    const on = { voiceCommandsEnabled: true };

    it('holds an interim command, then runs it once the pause confirms it', () => {
      vi.useFakeTimers();
      try {
        const { c, onCommand } = setup(SCRIPT, on);
        expect(c.feedTranscript('go forward')).toEqual({ type: 'pending' });
        expect(c.index).toBe(0);
        vi.advanceTimersByTime(COMMAND_CONFIRM_MS - 1);
        expect(c.index).toBe(0);
        vi.advanceTimersByTime(1);
        expect(c.index).toBe(4);
        expect(onCommand).toHaveBeenCalledExactlyOnceWith('go next');
      } finally {
        vi.useRealTimers();
      }
    });

    it('a final result confirms at once, and repeats of the same phrase never fire twice', () => {
      vi.useFakeTimers();
      try {
        const { c, onCommand } = setup(SCRIPT, on);
        expect(c.feedTranscript('go forward')).toEqual({ type: 'pending' });
        expect(c.feedTranscript('go forward')).toEqual({ type: 'pending' });
        expect(c.feedTranscript('go forward', true)).toEqual({ command: 'go next' });
        expect(c.feedTranscript('go forward', true)).toEqual({ type: 'none' });
        vi.advanceTimersByTime(COMMAND_CONFIRM_MS * 2);
        expect(c.index).toBe(4);
        expect(onCommand).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('drops the command when more words follow: it was speech', () => {
      vi.useFakeTimers();
      try {
        const { c, onCommand } = setup(SCRIPT, on);
        expect(c.feedTranscript('we should go back')).toEqual({ type: 'pending' });
        c.feedTranscript('we should go back to basics');
        vi.advanceTimersByTime(COMMAND_CONFIRM_MS * 2);
        expect(onCommand).not.toHaveBeenCalled();
        expect(c.index).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it('words spoken before a command never move the script after it', () => {
      const { c } = setup(SCRIPT, on);
      c.setIndex(9);
      // "the" was said before the command; the paragraph we jump back to contains "the".
      expect(c.feedTranscript('eta the theta go back', true)).toEqual({ command: 'go back' });
      expect(c.index).toBe(4);
      expect(c.feedTranscript('eta the theta go back')).toEqual({ type: 'none' });
      expect(c.index).toBe(4);
      // The utterance continues: only the new words are matched.
      expect(c.feedTranscript('eta the theta go back delta')).toEqual({ type: 'near', index: 5 });
      // A new utterance is matched in full again.
      expect(c.feedTranscript('epsilon')).toEqual({ type: 'near', index: 6 });
    });

    it('cancelPendingCommand drops a held command; disabled commands are plain text', () => {
      vi.useFakeTimers();
      try {
        const { c, settings, onCommand } = setup(SCRIPT, on);
        c.feedTranscript('go to the end');
        c.cancelPendingCommand();
        vi.advanceTimersByTime(COMMAND_CONFIRM_MS * 2);
        expect(c.index).toBe(0);
        settings.voiceCommandsEnabled = false;
        expect(c.feedTranscript('go to the end', true)).toEqual({ type: 'none' });
        expect(onCommand).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('voice commands in other languages, by sentence, and for the screen', () => {
    const on = { voiceCommandsEnabled: true };

    it('listens in the language of the script', () => {
      const { c, onCommand } = setup('', on);
      const script = 'Eins zwei. Drei vier.\nFünf sechs.\nSieben acht.';
      c.load(tokenize(script, { preserveFormatting: true }), { locale: 'de-DE' });
      expect(c.feedTranscript('nächster Absatz', true)).toEqual({ command: 'go next' });
      expect(word(c)).toBe('Fünf');
      c.beginUtterance();
      expect(c.feedTranscript('go next', true)).toEqual({ type: 'none' });
      c.beginUtterance();
      expect(c.feedTranscript('zurück zum Anfang', true)).toEqual({ command: 'go start' });
      // The recogniser fell back to English.
      c.configureMatcher({ locale: 'en-US' });
      c.beginUtterance();
      expect(c.feedTranscript('go to the end', true)).toEqual({ command: 'go finish' });
      expect(onCommand).toHaveBeenCalledTimes(3);
    });

    it('moves by sentence', () => {
      const { c } = setup('One two. Three four. Five six.', on);
      c.feedTranscript('next sentence', true);
      expect(word(c)).toBe('Three');
      c.beginUtterance();
      c.feedTranscript('previous sentence', true);
      expect(word(c)).toBe('One');
    });

    it('"mirror the text" keeps the place, and a page cannot follow the mouse', () => {
      const { c, onCommand, onIndexChange } = setup('One two three four five.', on);
      c.feedTranscript('one two');
      onIndexChange.mockClear();
      expect(c.feedTranscript('one two mirror the text', true)).toEqual({ command: 'mirror' });
      expect(onCommand).toHaveBeenCalledExactlyOnceWith('mirror');
      expect(onIndexChange).not.toHaveBeenCalled();
      expect(c.feedTranscript('one two mirror the text three')).toEqual({ type: 'near', index: 3 });
      c.beginUtterance();
      expect(c.feedTranscript('follow the mouse', true)).toEqual({ type: 'none' });
    });

    it('a command that still waits does not pull the text out of the reader’s hand', () => {
      vi.useFakeTimers();
      try {
        const { c, scrollEl, onCommand } = setup('One two.\nThree four.\nFive six.', on);
        c.feedTranscript('go to the end');
        scrollEl.dispatchEvent(new WheelEvent('wheel', { deltaY: 40 }));
        vi.advanceTimersByTime(COMMAND_CONFIRM_MS + 50);
        expect(onCommand).not.toHaveBeenCalled();
        expect(c.index).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('voice commands while reading', () => {
    const on = { voiceCommandsEnabled: true };
    const PARTS = 'a1 b1 c1.\na2 b2 c2.\na3 b3 c3.\na4 b4 c4.';
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('words of the script itself never run a command', () => {
      const cases: [script: string, said: string[], next: string][] = [
        [
          'Welcome to the show.\nPress the arrow and go to the top.\nThen read slowly.',
          ['welcome to the show', 'press the arrow and go to the top'],
          'Then',
        ],
        [
          'One two three.\n\nIf you miss it you can always go back.\n\n[look up]\n\nNow the next part.',
          ['one two three', 'if you miss it you can always go back'],
          'Now',
        ],
      ];
      for (const [script, said, next] of cases) {
        const { c, onCommand } = setup(script, on);
        for (const sentence of said) say(c, sentence);
        expect(onCommand).not.toHaveBeenCalled();
        expect(word(c)).toBe(next);
      }
    });

    it('the built-in demo, which quotes every command, can be read aloud with commands on', () => {
      const { c, onCommand } = setup(DEMO_SCRIPT, on);
      for (const line of DEMO_SCRIPT.replace(/\[[^\]]*\]/g, '').split('\n')) {
        const words = line.split(/\s+/).filter((w) => /\p{L}/u.test(w));
        for (let i = 0; i < words.length; i += 9) say(c, words.slice(i, i + 9).join(' '));
      }
      expect(onCommand).not.toHaveBeenCalled();
      expect(c.finished).toBe(true);
    });

    it('a corrected command runs once and its words do not move the script', () => {
      const { c, onCommand } = setup('a1 b1 c1.\nwe want to go to the shop.\na3 b3 c3.', on);
      c.feedTranscript('go next');
      vi.advanceTimersByTime(COMMAND_CONFIRM_MS + 50);
      expect(word(c)).toBe('we');
      for (const correction of ['go text', 'go next', 'go to next']) {
        c.feedTranscript(correction, correction === 'go to next');
        vi.advanceTimersByTime(COMMAND_CONFIRM_MS + 50);
      }
      expect(onCommand).toHaveBeenCalledTimes(1);
      expect(word(c)).toBe('we');
    });

    it('the same command said twice runs twice', () => {
      const { c, onCommand } = setup(PARTS, on);
      c.feedTranscript('go next', true);
      vi.advanceTimersByTime(3000);
      c.feedTranscript('go next go next', true); // the same recogniser
      c.beginUtterance();
      c.feedTranscript('go next', true); // the next one
      expect(onCommand).toHaveBeenCalledTimes(3);
      expect(word(c)).toBe('a4');
    });

    it('a tap wins over a command that still waits', () => {
      const { c, container, onCommand } = setup(PARTS, on);
      c.feedTranscript('go to the end');
      vi.advanceTimersByTime(200);
      container.querySelector<HTMLElement>('#w-5')!.click();
      vi.advanceTimersByTime(1000);
      c.feedTranscript('go to the end', true);
      expect(onCommand).not.toHaveBeenCalled();
      expect(c.index).toBe(5);
    });

    it('changing a setting right after a command does not run it again', () => {
      const { c, onCommand } = setup(PARTS, on);
      c.feedTranscript('go next');
      vi.advanceTimersByTime(COMMAND_CONFIRM_MS + 50);
      c.configureMatcher();
      c.feedTranscript('go next', true);
      expect(onCommand).toHaveBeenCalledTimes(1);
      expect(word(c)).toBe('a2');
    });
  });

  describe('moving by hand while the recogniser is in the middle of a sentence', () => {
    const SCRIPT = [
      'Our company started in a small garage with two people and one big idea.',
      'Today we serve customers in forty countries and we keep growing every month.',
      'Next year we open three new offices and hire many more engineers.',
    ].join('\n\n');
    const find = (c: PrompterController, raw: string): number =>
      c.tokens.findIndex((t) => t.raw === raw);
    const SAID = 'today we serve customers in forty countries';

    it('a tap, Restart and the arrow keys are not undone by words said before', () => {
      const moves: [move: (c: PrompterController, container: HTMLElement) => void, to: string][] = [
        [(c, el) => el.querySelector<HTMLElement>(`#w-${find(c, 'Next')}`)!.click(), 'Next'],
        [(c) => c.restart(), 'Our'],
        [(c) => c.navigateParagraph(-1), 'Today'],
        [(c) => c.step(-1), 'countries'],
      ];
      for (const [move, to] of moves) {
        const { c, container } = setup(SCRIPT);
        c.setIndex(find(c, 'Today'));
        c.feedTranscript('today we serve customers');
        c.feedTranscript(SAID);
        expect(word(c)).toBe('and');
        move(c, container);
        expect(word(c)).toBe(to);
        c.feedTranscript(SAID, true); // the final version of what was said before
        expect(word(c)).toBe(to);
      }
    });

    it('goes on with the words that follow the move', () => {
      const { c } = setup(SCRIPT);
      c.feedTranscript('our company started');
      c.setIndex(find(c, 'Next'));
      c.feedTranscript('our company started next year we open');
      expect(word(c)).toBe('three');
    });

    it('after the last word an earlier line can be read again', () => {
      const { c } = setup(SCRIPT);
      c.setIndex(c.tokens.length - 1);
      c.feedTranscript('engineers', true);
      expect(c.finished).toBe(true);
      c.beginUtterance();
      expect(c.feedTranscript(SAID, true)).toMatchObject({ type: 'jump' });
      expect(word(c)).toBe('and');
    });

    it('loading the script again does not match the old words a second time', () => {
      const { c } = setup(SCRIPT);
      c.feedTranscript('our company started in a small');
      const index = c.index;
      c.load(tokenize(SCRIPT, { preserveFormatting: true }));
      c.setIndex(index);
      c.feedTranscript('our company started in a small');
      expect(word(c)).toBe('garage');
      c.feedTranscript('our company started in a small garage');
      expect(word(c)).toBe('with');
    });
  });

  describe('scrolling', () => {
    const LINE = 60;
    const PER_LINE = 5;
    let frames: Array<(now: number) => void> = [];
    let now = 0;
    /** Runs the page for `ms` at 60 frames per second and returns where the text was in each frame. */
    const run = (ms: number, el: HTMLElement): number[] => {
      const seen: number[] = [];
      for (const end = now + ms; now < end;) {
        now += 1000 / 60;
        vi.advanceTimersByTime(1000 / 60);
        for (const frame of frames.splice(0)) frame(now);
        seen.push(el.scrollTop);
      }
      return seen;
    };
    /** 60 lines of five words, laid out like a browser would. */
    const page = (overrides: Partial<Settings> = {}) => {
      const text = Array.from({ length: 300 }, (_, i) => `word${i}`).join(' ');
      const made = setup(text, {
        activeLinePosition: 50,
        smoothAnimations: false,
        ...overrides,
      });
      for (const span of made.container.querySelectorAll('span')) {
        const top = 300 + Math.floor(Number(span.dataset['i']) / PER_LINE) * LINE;
        Object.defineProperty(span, 'offsetTop', { value: top });
      }
      made.c.setIndex(0, { animate: false });
      return made;
    };
    const hand = (el: HTMLElement, type: string, scrollTop: number): void => {
      el.dispatchEvent(type === 'wheel' ? new WheelEvent('wheel', { deltaY: 9 }) : new Event(type));
      el.scrollTop = scrollTop;
      el.dispatchEvent(new Event('scroll'));
    };

    beforeEach(() => {
      now = 0;
      frames = [];
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      vi.spyOn(performance, 'now').mockImplementation(() => now);
      vi.stubGlobal('requestAnimationFrame', (f: (now: number) => void) => frames.push(f));
      vi.stubGlobal('cancelAnimationFrame', () => (frames = []));
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it('smooth: glides without stopping while the voice moves on, and arrives', () => {
      const { c, scrollEl } = page({ smoothAnimations: true });
      const seen: number[] = [];
      for (let i = 1; i <= 60; i++) {
        c.setIndex(i); // a new line every five words, that is every half second
        seen.push(...run(100, scrollEl));
      }
      const steps = seen.slice(1).map((y, i) => y - seen[i]!);
      expect(Math.min(...steps)).toBeGreaterThanOrEqual(0); // never back
      const underWay = steps.slice(60, -30); // two pixels per frame on average
      expect(Math.min(...underWay)).toBeGreaterThan(0.5); // no stop and go
      expect(Math.max(...underWay)).toBeLessThan(4); // no leaps
      run(2000, scrollEl);
      expect(scrollEl.scrollTop).toBe(12 * LINE);
      expect(frames).toHaveLength(0); // and rests
    });

    it('without smooth scrolling the line is there at once', () => {
      const { c, scrollEl } = page({ smoothAnimations: false });
      c.setIndex(50);
      expect(scrollEl.scrollTop).toBe(10 * LINE);
    });

    it('the reader scrolls: nothing pulls back, and reading goes on from the active line', () => {
      const { c, scrollEl, onIndexChange } = page();
      c.feedTranscript('word0 word1');
      expect(c.index).toBe(2);
      hand(scrollEl, 'wheel', 6 * LINE + 10);
      c.feedTranscript('word0 word1 word2 word3 word4 word5'); // still talking
      expect(scrollEl.scrollTop).toBe(6 * LINE + 10);
      expect(c.index).toBe(2);
      hand(scrollEl, 'scroll', 8 * LINE - 10); // momentum
      vi.advanceTimersByTime(HAND_SETTLE_MS);
      expect(c.index).toBe(8 * PER_LINE);
      expect(onIndexChange).toHaveBeenLastCalledWith(40);
      expect(scrollEl.scrollTop).toBe(8 * LINE - 10);
      c.feedTranscript('word0 word1 word2 word3 word4 word5 word40 word41');
      expect(c.index).toBe(42);
      expect(scrollEl.scrollTop).toBe(8 * LINE);
    });

    it('a finger on the screen holds the text until it is lifted', () => {
      const { c, scrollEl } = page();
      hand(scrollEl, 'touchmove', 5 * LINE);
      vi.advanceTimersByTime(3000);
      c.setIndexFromScroller(1);
      expect(c.index).toBe(0);
      scrollEl.dispatchEvent(new Event('touchend'));
      vi.advanceTimersByTime(HAND_SETTLE_MS);
      expect(c.index).toBe(5 * PER_LINE);
      c.setIndexFromScroller(26);
      expect(c.index).toBe(26);
    });

    it('a tiny movement keeps the word, and a tap during the movement wins', () => {
      const { c, container, scrollEl } = page();
      c.setIndex(13);
      hand(scrollEl, 'touchmove', 2 * LINE + 6);
      scrollEl.dispatchEvent(new Event('touchend'));
      vi.advanceTimersByTime(HAND_SETTLE_MS);
      expect(c.index).toBe(13);
      hand(scrollEl, 'wheel', 9 * LINE);
      container.querySelector<HTMLElement>('#w-47')!.click();
      vi.advanceTimersByTime(HAND_SETTLE_MS);
      expect(c.index).toBe(47);
    });

    it('a far jump does not fade thousands of words', () => {
      const { c, container, scrollEl } = page();
      c.setIndex(5);
      expect(container).not.toHaveClass('vp-no-fade');
      c.setIndex(290);
      expect(container).toHaveClass('vp-no-fade');
      run(100, scrollEl);
      expect(container).not.toHaveClass('vp-no-fade');
    });
  });

  it('configureMatcher keeps the index and destroy clears the DOM', () => {
    const { c, container } = setup('a b c');
    c.setIndex(2);
    c.configureMatcher({ locale: 'en-US' });
    expect(c.index).toBe(2);
    c.destroy();
    expect(container.children).toHaveLength(0);
  });
});
