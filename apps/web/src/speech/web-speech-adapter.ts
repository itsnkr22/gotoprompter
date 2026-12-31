// Web Speech API adapter (spec §7.2).
import { splitSpoken } from '@gotoprompter/prompter-core';
import { isAndroid } from '../platform';
import { SpeechEmitter } from './types';
import type { SpeechAdapter, SpeechErrorCode } from './types';

/* Minimal typings for the (still prefixed) Web Speech API. */
interface SRResultAlt {
  transcript: string;
  confidence?: number;
}
interface SRResult {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SRResultAlt;
}
interface SREvent {
  resultIndex: number;
  results: { length: number; [index: number]: SRResult };
}
interface SRErrorEvent {
  error: string;
  message?: string;
}
interface SRInstance {
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  lang: string;
  onresult: ((e: SREvent) => void) | null;
  onerror: ((e: SRErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type SRConstructor = new () => SRInstance;

declare global {
  interface Window {
    SpeechRecognition?: SRConstructor;
    webkitSpeechRecognition?: SRConstructor;
  }
}

const ERROR_MAP: Record<string, SpeechErrorCode> = {
  'not-allowed': 'not-allowed',
  'service-not-allowed': 'service-not-allowed',
  'audio-capture': 'audio-capture',
  aborted: 'aborted',
  network: 'network',
  'language-not-supported': 'language-not-supported',
  'no-speech': 'no-speech',
};

export function getSpeechRecognitionCtor(): SRConstructor | undefined {
  if (typeof window === 'undefined') return undefined;
  return window.SpeechRecognition ?? window.webkitSpeechRecognition;
}

/** How long stop() may take before the instance is aborted and treated as ended. */
export const STOP_TIMEOUT_MS = 1500;
/** Older results leave the transcript once this much newer text follows them. */
export const KEEP_CHARS = 400;

/**
 * Chrome on Android reports the steps of one sentence ("we", "we are", "we are here") as separate
 * results. True when `next` is such a further step and not the next sentence.
 */
export function continuesResult(previous: string, next: string, locale?: string): boolean {
  const a = splitSpoken(previous, locale);
  const b = splitSpoken(next, locale);
  if (a.length === 0 || b.length < a.length || a[0] !== b[0]) return false;
  return a.filter((word, i) => word === b[i]).length * 2 >= a.length;
}

/** Joins the results of one recogniser instance into one growing transcript. */
class Transcript {
  /** Results before this one were dropped. */
  private first = 0;
  /** For each result: is it a further step of the one before? Decided when it first appears. */
  private readonly steps: boolean[] = [];

  constructor(
    private readonly locale: string,
    private readonly stepwise: boolean,
  ) {}

  read(results: SREvent['results']): { text: string; isFinal: boolean; dropped: string } {
    const parts: { text: string; end: number }[] = [];
    let isFinal = false;
    for (let i = this.first; i < results.length; i++) {
      const best = results[i]?.[0];
      const text = best?.transcript.trim() ?? '';
      if (!text) continue;
      const before = parts[parts.length - 1];
      if (this.stepwise && before) {
        this.steps[i] ??= continuesResult(before.text, text, this.locale);
        if (this.steps[i]) parts.pop();
      }
      parts.push({ text, end: i + 1 });
      // A step counts as final only with a confidence; the others are guesses on the way.
      isFinal = !!results[i]?.isFinal && !(this.stepwise && best?.confidence === 0);
    }
    let kept = 0;
    let from = parts.length;
    while (from > 0 && kept < KEEP_CHARS) kept += parts[--from]!.text.length + 1;
    if (from > 0) this.first = parts[from - 1]!.end;
    const join = (list: typeof parts): string => list.map((p) => p.text).join(' ');
    return { text: join(parts.slice(from)), isFinal, dropped: join(parts.slice(0, from)) };
  }
}

export class WebSpeechAdapter extends SpeechEmitter implements SpeechAdapter {
  readonly supported: boolean;
  private readonly Ctor: SRConstructor | undefined;
  private recognition: SRInstance | null = null;
  private locale = 'en-US';
  private stopTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    ctor: SRConstructor | undefined = getSpeechRecognitionCtor(),
    private readonly android: boolean = isAndroid(),
  ) {
    super();
    this.Ctor = ctor;
    this.supported = !!ctor;
  }

  get running(): boolean {
    return this.recognition !== null;
  }

  setLanguage(locale: string): void {
    this.locale = locale;
  }

  start(): void {
    if (!this.Ctor) throw new Error('SpeechRecognition unsupported');
    if (this.recognition) throw new Error('already started');
    // A new instance per start: Safari misbehaves when one is reused after an error.
    const r = new this.Ctor();
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.lang = this.locale;
    const transcript = new Transcript(this.locale, this.android);
    let fresh = true;
    // Every handler ignores events from an instance that is no longer the current one.
    r.onresult = (e) => {
      if (this.recognition !== r) return;
      const { text, isFinal, dropped } = transcript.read(e.results);
      this.emitTranscript({
        text,
        isFinal,
        ...(fresh ? { fresh } : {}),
        ...(dropped ? { dropped } : {}),
      });
      fresh = false;
    };
    r.onerror = (e) => {
      if (this.recognition !== r) return;
      this.emitError(ERROR_MAP[e.error] ?? 'unknown', e);
    };
    r.onend = () => {
      if (this.recognition !== r) return;
      this.finish(r);
    };
    this.recognition = r;
    try {
      r.start();
    } catch (err) {
      this.recognition = null;
      throw err;
    }
  }

  stop(): void {
    const r = this.recognition;
    if (!r) return;
    try {
      r.stop();
    } catch {
      /* ignore */
    }
    // Some engines never fire `end` after stop(); abort and report the end ourselves.
    if (this.stopTimer) clearTimeout(this.stopTimer);
    this.stopTimer = setTimeout(() => {
      this.stopTimer = null;
      if (this.recognition !== r) return;
      try {
        r.abort();
      } catch {
        /* ignore */
      }
      this.finish(r);
    }, STOP_TIMEOUT_MS);
  }

  private finish(r: SRInstance): void {
    if (this.stopTimer) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    r.onresult = null;
    r.onerror = null;
    r.onend = null;
    this.recognition = null;
    this.emitEnd();
  }
}
