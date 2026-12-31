import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSpeechAdapter } from '../src/speech/fake-speech-adapter';
import {
  FIRST_DELAY_MS,
  GIVE_UP_MS,
  MAX_DELAY_MS,
  QUIET_RESTART_MS,
  RESTART_LIMIT,
  RETRY_MS,
  SILENT_FAIL_MS,
  START_RETRIES,
  STEADY_MS,
  SpeechSession,
  WATCHDOG_MS,
} from '../src/speech/speech-session';
import { useRuntimeStore } from '../src/state/runtime';
import { DEFAULT_SETTINGS } from '../src/state/settings';

function make(opts: { supported?: boolean; online?: boolean } = {}) {
  const adapter = new FakeSpeechAdapter();
  adapter.supported = opts.supported ?? true;
  const controller = {
    feedTranscript: vi.fn().mockReturnValue({ type: 'near', index: 1 }),
    beginUtterance: vi.fn(),
    forget: vi.fn(),
    cancelPendingCommand: vi.fn(),
    configureMatcher: vi.fn(),
  };
  const onListeningChange = vi.fn();
  let now = 0;
  let online = opts.online ?? true;
  const session = new SpeechSession(adapter, {
    controller: () => controller as never,
    getSettings: () => ({ ...DEFAULT_SETTINGS }),
    runtime: () => useRuntimeStore.getState(),
    onListeningChange,
    now: () => now,
    isOnline: () => online,
  });
  return {
    adapter,
    controller,
    session,
    onListeningChange,
    tick: (ms: number) => (now += ms),
    setOnline: (b: boolean) => (online = b),
  };
}

/** The recogniser fails, now and shortly after each of the next `times - 1` starts. */
function failRepeatedly(
  { adapter, tick }: ReturnType<typeof make>,
  code: 'network' | 'unknown' | 'audio-capture',
  times: number,
): void {
  for (let i = 0; i < times; i++) {
    if (!adapter.started) return; // it gave up
    adapter.emitError(code);
    adapter.emitEnd();
    for (let ms = 0; ms < MAX_DELAY_MS && !adapter.started; ms += 50) {
      tick(50);
      vi.advanceTimersByTime(50);
    }
  }
}

const toastsInclude = (text: string): boolean =>
  useRuntimeStore.getState().toasts.some((t) => t.message.includes(text));

describe('SpeechSession', () => {
  beforeEach(() => {
    useRuntimeStore.getState().reset();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('opens the unsupported modal when the API is missing', () => {
    const { session } = make({ supported: false });
    session.start();
    expect(useRuntimeStore.getState().openModal).toBe('browserUnsupported');
  });

  it('starts, forwards transcripts with their final flag, and stops', () => {
    const { session, adapter, controller, onListeningChange } = make();
    session.start();
    expect(onListeningChange).toHaveBeenLastCalledWith(true);
    adapter.emit('hello');
    expect(controller.feedTranscript).toHaveBeenCalledWith('hello', false);
    adapter.emit('hello there', true);
    expect(controller.feedTranscript).toHaveBeenLastCalledWith('hello there', true);
    session.stop();
    expect(onListeningChange).toHaveBeenLastCalledWith(false);
    expect(adapter.started).toBe(false);
    expect(controller.cancelPendingCommand).toHaveBeenCalled();
  });

  it('tells the matcher when a transcript starts over and what left its start', () => {
    const { session, adapter, controller } = make();
    session.start();
    adapter.emit('first sentence', true);
    adapter.emit('second');
    adapter.emit('second sentence');
    expect(controller.beginUtterance).toHaveBeenCalledTimes(2);
    (adapter as unknown as { emitTranscript(u: object): void }).emitTranscript({
      text: 'sentence goes on',
      isFinal: false,
      dropped: 'second',
    });
    expect(controller.forget).toHaveBeenCalledExactlyOnceWith('second');
    expect(controller.feedTranscript).toHaveBeenLastCalledWith('sentence goes on', false);
  });

  it('ignores a late transcript that arrives after stop', () => {
    const { session, adapter, controller } = make();
    session.start();
    adapter.emit('one');
    session.stop();
    adapter.emit('two');
    expect(controller.feedTranscript).toHaveBeenCalledTimes(1);
  });

  it('silent fail: an instant end with no result and no error opens the unsupported modal', () => {
    const { session, adapter } = make();
    session.start();
    adapter.emitEnd();
    expect(useRuntimeStore.getState().openModal).toBe('browserUnsupported');
    expect(session.listening).toBe(false);
  });

  it('a first start that listened for a while and then ended is not a failure', () => {
    const { session, adapter, tick } = make();
    session.start();
    tick(SILENT_FAIL_MS + 1);
    adapter.emitEnd();
    expect(useRuntimeStore.getState().openModal).toBeNull();
    expect(session.listening).toBe(true);
    expect(adapter.startCount).toBe(2);
  });

  it('silence on the very first start keeps listening instead of blaming the browser', () => {
    const { session, adapter } = make();
    session.start();
    adapter.emitError('no-speech');
    adapter.emitEnd();
    expect(useRuntimeStore.getState().openModal).toBeNull();
    expect(session.listening).toBe(true);
    expect(adapter.startCount).toBe(2);
  });

  it('first-start permission and device errors explain themselves without the modal', () => {
    const cases = [
      ['not-allowed', 'Microphone access was blocked'],
      ['service-not-allowed', 'Microphone access was blocked'],
      ['audio-capture', 'No microphone was found'],
    ] as const;
    for (const [code, text] of cases) {
      useRuntimeStore.getState().reset();
      const { session, adapter } = make();
      session.start();
      adapter.emitError(code);
      expect(useRuntimeStore.getState().openModal, code).toBeNull();
      expect(toastsInclude(text), code).toBe(true);
      expect(session.listening).toBe(false);
    }
    useRuntimeStore.getState().reset();
    const { session, adapter } = make();
    session.start();
    adapter.emitError('aborted');
    expect(useRuntimeStore.getState().openModal).toBeNull();
    expect(session.listening).toBe(false);
  });

  it('network error: unsupported modal when online and unproven, offline toast when offline', () => {
    const a = make();
    a.session.start();
    a.adapter.emitError('network');
    expect(useRuntimeStore.getState().openModal).toBe('browserUnsupported');

    useRuntimeStore.getState().reset();
    const b = make({ online: false });
    b.session.start();
    b.adapter.emitError('network');
    expect(useRuntimeStore.getState().openModal).toBeNull();
    expect(toastsInclude("You're offline")).toBe(true);
    expect(b.session.listening).toBe(false);

    useRuntimeStore.getState().reset();
    const c = make();
    c.session.start();
    c.adapter.emit('working');
    c.setOnline(false);
    c.adapter.emitError('network'); // it worked before: a dropped connection
    c.adapter.emitEnd();
    expect(c.session.listening).toBe(true);
  });

  it('a dropped connection is bridged: it tries again, less and less often, and says so', () => {
    const made = make();
    const { session, adapter } = made;
    const pass = (ms: number): void => {
      made.tick(ms);
      vi.advanceTimersByTime(ms);
    };
    const fail = (): void => {
      adapter.emitError('network');
      adapter.emitEnd();
    };
    session.start();
    adapter.emit('first word');
    fail();
    expect(toastsInclude('Connection lost')).toBe(false); // one hiccup is not worth a message
    pass(FIRST_DELAY_MS);
    expect(adapter.startCount).toBe(2);
    fail();
    expect(toastsInclude('Connection lost')).toBe(true);
    pass(FIRST_DELAY_MS);
    expect(adapter.startCount).toBe(2);
    pass(FIRST_DELAY_MS);
    expect(adapter.startCount).toBe(3);
    failRepeatedly(made, 'network', 10);
    expect(session.listening).toBe(true);
    expect(adapter.started).toBe(true);
    pass(STEADY_MS); // it holds again
    expect(toastsInclude('Connection lost')).toBe(false);
    adapter.emit('second word');
    expect(session.listening).toBe(true);
  });

  it('starts again at once when the network is back', () => {
    const { session, adapter } = make();
    session.start();
    adapter.emit('first word');
    for (let i = 0; i < 6; i++) {
      adapter.emitError('network');
      adapter.emitEnd();
      window.dispatchEvent(new Event('online'));
      expect(adapter.startCount).toBe(2 + i);
    }
    expect(session.listening).toBe(true);
  });

  it('gives up with an explanation when nothing works for a long time', () => {
    const made = make();
    const { session, adapter } = made;
    session.start();
    adapter.emit('first word');
    failRepeatedly(made, 'unknown', 100);
    expect(session.listening).toBe(false);
    expect(adapter.startCount).toBeGreaterThan(GIVE_UP_MS / MAX_DELAY_MS - 2);
    expect(toastsInclude('keeps stopping')).toBe(true);
    expect(toastsInclude('Starting it again')).toBe(false);
  });

  it('another microphone takes over when the one in use is unplugged', () => {
    const made = make();
    const { session, adapter } = made;
    session.start();
    adapter.emit('first word');
    failRepeatedly(made, 'audio-capture', 1);
    adapter.emit('second word');
    expect(session.listening).toBe(true);
    expect(useRuntimeStore.getState().toasts).toHaveLength(0);
    failRepeatedly(made, 'audio-capture', 3);
    expect(session.listening).toBe(false);
    expect(toastsInclude('No microphone was found')).toBe(true);
  });

  it('repeated silence time-outs slow the restarts down but never stop listening', () => {
    const { session, adapter } = make();
    session.start();
    adapter.emit('first word');
    for (let i = 0; i < RESTART_LIMIT; i++) adapter.emitEnd();
    expect(adapter.startCount).toBe(1 + RESTART_LIMIT);
    adapter.emitEnd(); // over the limit, but only silence: wait, then carry on
    expect(adapter.startCount).toBe(1 + RESTART_LIMIT);
    expect(session.listening).toBe(true);
    vi.advanceTimersByTime(QUIET_RESTART_MS);
    expect(adapter.startCount).toBe(2 + RESTART_LIMIT);
    expect(toastsInclude('keeps stopping')).toBe(false);
  });

  it('retries a start() that throws, then gives up with a toast', () => {
    const { session, adapter } = make();
    adapter.throwOnStart = new Error('InvalidStateError');
    session.start();
    expect(session.listening).toBe(true);
    expect(adapter.startCount).toBe(0);
    vi.advanceTimersByTime(RETRY_MS);
    expect(adapter.startCount).toBe(1);

    const b = make();
    b.adapter.start = () => {
      throw new Error('InvalidStateError');
    };
    b.session.start();
    vi.advanceTimersByTime(RETRY_MS * (START_RETRIES + 1));
    expect(b.session.listening).toBe(false);
    expect(toastsInclude('keeps stopping')).toBe(true);
  });

  it('quick taps on the button end up in the state that was tapped last', () => {
    for (const windDown of [100, 1200]) {
      useRuntimeStore.getState().reset();
      const { session, adapter } = make();
      adapter.stop = () => void setTimeout(() => adapter.emitEnd(), windDown);
      session.start(); // the very first start: nothing has been heard yet
      vi.advanceTimersByTime(300);
      session.stop();
      vi.advanceTimersByTime(50);
      session.start(); // the old recogniser is still winding down
      vi.advanceTimersByTime(3000);
      expect(useRuntimeStore.getState().openModal).toBeNull();
      expect(session.listening).toBe(true);
      expect(adapter.started).toBe(true);
      session.stop();
      session.start();
      session.stop();
      vi.advanceTimersByTime(5000);
      expect(session.listening).toBe(false);
      expect(adapter.started).toBe(false);
    }
  });

  it('a new language or microphone starts a new recogniser, unless listening stopped meanwhile', () => {
    const { session, adapter } = make();
    adapter.stop = () => void setTimeout(() => adapter.emitEnd(), 200);
    session.start();
    adapter.emit('hello');
    session.setLanguage('fr-FR');
    session.setLanguage('fr-FR');
    vi.advanceTimersByTime(300);
    expect(adapter.startCount).toBe(2);
    expect(adapter.language).toBe('fr-FR');
    session.restart();
    vi.advanceTimersByTime(100);
    session.stop();
    vi.advanceTimersByTime(5000);
    expect(adapter.started).toBe(false);
    expect(adapter.startCount).toBe(2);
    session.restart();
    expect(adapter.startCount).toBe(2);
  });

  it('a recogniser that went silent for good is replaced', () => {
    const { session, adapter } = make();
    session.start();
    adapter.emit('hello');
    vi.advanceTimersByTime(WATCHDOG_MS - 1);
    expect(adapter.startCount).toBe(1);
    vi.advanceTimersByTime(1);
    expect(adapter.startCount).toBe(2);
    expect(session.listening).toBe(true);
  });

  describe('in a hidden tab', () => {
    const show = (state: 'hidden' | 'visible'): void => {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    afterEach(() => show('visible'));

    it('goes on listening when the reader comes back, whatever the engine reported', () => {
      for (const error of [null, 'aborted', 'not-allowed', 'network'] as const) {
        useRuntimeStore.getState().reset();
        const { session, adapter } = make();
        session.start();
        if (error) adapter.emit('hello');
        show('hidden'); // within three seconds of the first start when nothing was said yet
        if (error) adapter.emitError(error);
        adapter.emitEnd();
        vi.advanceTimersByTime(60_000);
        expect(adapter.startCount, String(error)).toBe(1);
        show('visible');
        expect(adapter.startCount, String(error)).toBe(2);
        expect(session.listening).toBe(true);
        expect(useRuntimeStore.getState().openModal).toBeNull();
        expect(useRuntimeStore.getState().toasts).toHaveLength(0);
        session.destroy();
      }
    });
  });

  it('language-not-supported falls back to English with a toast', () => {
    const { session, adapter, controller } = make();
    session.start();
    adapter.emit('x');
    adapter.emitError('language-not-supported');
    expect(adapter.language).toBe('en-US');
    expect(useRuntimeStore.getState().selectedLanguage).toBe('en-US');
    expect(controller.configureMatcher).toHaveBeenCalledWith({ locale: 'en-US' });
    expect(toastsInclude('Switched to English')).toBe(true);
    adapter.emitEnd();
    expect(session.listening).toBe(true);
  });

  it('stops with an explanation when another tab takes the recogniser', () => {
    const { session, adapter } = make();
    session.start();
    adapter.emit('x');
    adapter.emitError('aborted');
    expect(session.listening).toBe(false);
    expect(toastsInclude('another tab or app')).toBe(true);
    adapter.emitEnd();
    vi.advanceTimersByTime(10_000);
    expect(adapter.startCount).toBe(1);
  });
});
