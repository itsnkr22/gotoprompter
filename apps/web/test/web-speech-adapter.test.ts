import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TranscriptUpdate } from '../src/speech/types';
import {
  KEEP_CHARS,
  STOP_TIMEOUT_MS,
  WebSpeechAdapter,
  continuesResult,
} from '../src/speech/web-speech-adapter';

type Result = [text: string, isFinal?: boolean, confidence?: number];

/** Behaves like a browser's recogniser: `end` comes a moment after stop(). */
class FakeRecognition {
  static last: FakeRecognition;
  static silent = false;
  lang = '';
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  aborted = false;
  constructor() {
    FakeRecognition.last = this;
  }
  start(): void {}
  stop(): void {
    if (!FakeRecognition.silent) setTimeout(() => this.onend?.(), 100);
  }
  abort(): void {
    this.aborted = true;
  }
  report(...results: Result[]): void {
    this.onresult?.({
      resultIndex: results.length - 1,
      results: results.map(([transcript, isFinal = false, confidence = 0.9]) =>
        Object.assign([{ transcript, confidence }], { isFinal }),
      ),
    });
  }
}

function make(android = false) {
  const adapter = new WebSpeechAdapter(FakeRecognition as never, android);
  const heard: TranscriptUpdate[] = [];
  const ended = vi.fn();
  adapter.onTranscript((u) => heard.push(u));
  adapter.onEnd(ended);
  adapter.start();
  return { adapter, heard, ended, last: () => heard[heard.length - 1]! };
}

describe('WebSpeechAdapter', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeRecognition.silent = false;
  });
  afterEach(() => vi.useRealTimers());

  it('joins all results of one recogniser into one transcript, with spaces between them', () => {
    const { heard } = make();
    FakeRecognition.last.report(['we will']);
    FakeRecognition.last.report(['we will win.', true], ['Then we']);
    FakeRecognition.last.report(['we will win.', true], [' Then we celebrate', true]);
    expect(heard).toEqual([
      { text: 'we will', isFinal: false, fresh: true },
      { text: 'we will win. Then we', isFinal: false },
      { text: 'we will win. Then we celebrate', isFinal: true },
    ]);
  });

  it('starts over with every new recogniser', () => {
    const { adapter, last } = make();
    FakeRecognition.last.report(['one', true]);
    FakeRecognition.last.onend?.();
    adapter.start();
    FakeRecognition.last.report(['two']);
    expect(last()).toEqual({ text: 'two', isFinal: false, fresh: true });
  });

  it('drops old results from a long transcript and says which words went', () => {
    const { heard, last } = make();
    const sentence = (i: number): Result => [`sentence number ${i} ${'x'.repeat(80)}`, true];
    const all: Result[] = [];
    for (let i = 0; i < 40; i++) {
      all.push(sentence(i));
      FakeRecognition.last.report(...all);
    }
    expect(last().text.length).toBeLessThan(KEEP_CHARS + 200);
    expect(last().text.endsWith(sentence(39)[0])).toBe(true);
    const dropped = heard.flatMap((u) => (u.dropped ? [u.dropped] : []));
    expect(`${dropped.join(' ')} ${last().text}`).toBe(all.map((r) => r[0]).join(' '));
  });

  it('Android: the steps of a sentence replace each other instead of piling up', () => {
    const { last } = make(true);
    FakeRecognition.last.report(['hello', true, 0], ['hello how', true, 0]);
    expect(last()).toEqual({ text: 'hello how', isFinal: false, fresh: true });
    FakeRecognition.last.report(
      ['hello', true, 0],
      ['hello how', true, 0],
      ['hello how are you', true, 0.8],
      ['fine thanks', true, 0],
    );
    expect(last().text).toBe('hello how are you fine thanks');
    // The same report elsewhere is two sentences.
    const desktop = make();
    FakeRecognition.last.report(['go next', true], ['go next', true]);
    expect(desktop.last().text).toBe('go next go next');
  });

  it('tells the next step of a sentence from the next sentence', () => {
    expect(continuesResult('I want to', 'I want two apples')).toBe(true);
    expect(continuesResult('If you pause, it pauses', 'If you skip ahead, it skips')).toBe(false);
    expect(continuesResult('we will win', 'we will')).toBe(false);
  });

  it('ends a recogniser that never answers stop()', () => {
    const { adapter, ended } = make();
    FakeRecognition.silent = true;
    adapter.stop();
    vi.advanceTimersByTime(STOP_TIMEOUT_MS - 1);
    expect(ended).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ended).toHaveBeenCalledTimes(1);
    expect(FakeRecognition.last.aborted).toBe(true);
    expect(() => adapter.start()).not.toThrow();
  });

  it('uses a new language from the next start on', () => {
    const { adapter } = make();
    adapter.setLanguage('fr-FR');
    vi.advanceTimersByTime(5000);
    expect(FakeRecognition.last.lang).toBe('en-US');
    adapter.stop();
    vi.advanceTimersByTime(100);
    adapter.start();
    expect(FakeRecognition.last.lang).toBe('fr-FR');
  });
});
