// Owns start/stop, auto-restart, silent-fail detection and routing of transcripts (spec §7.3).
import { COPY } from '../modals/copy';
import { isAndroid, isIOS, isIPad, isStandalone } from '../platform';
import type { PrompterController } from '../prompter/prompter-controller';
import type { RuntimeStore } from '../state/runtime';
import type { Settings } from '../state/settings';
import type { SpeechAdapter, SpeechErrorCode, TranscriptUpdate } from './types';

export interface SpeechSessionDeps {
  controller: () => PrompterController | null;
  getSettings: () => Settings;
  runtime: () => RuntimeStore;
  onListeningChange: (listening: boolean) => void;
  /** Injected for tests. */
  now?: () => number;
  /** Injected for tests; defaults to navigator.onLine. */
  isOnline?: () => boolean;
}

/** After this many ends in a row on silence, restarts slow down. */
export const RESTART_LIMIT = 5;
export const RESTART_WINDOW_MS = 10_000;
export const QUIET_RESTART_MS = 1000;
/** A first start that ends sooner than this with no result and no error is a silent failure. */
export const SILENT_FAIL_MS = 3000;
/** Delay before retrying a start() that threw. */
export const RETRY_MS = 300;
export const START_RETRIES = 6;
/** After an error: wait this long, twice as long after each further one, up to the maximum. */
export const FIRST_DELAY_MS = 250;
export const MAX_DELAY_MS = 5000;
/** Stop trying when nothing worked for this long. */
export const GIVE_UP_MS = 120_000;
/** A recogniser that runs this long without an error works again. */
export const STEADY_MS = 3000;
/** Some engines die without a word. With no sign of life for this long, a new one takes over. */
export const WATCHDOG_MS = 45_000;

type Timer = ReturnType<typeof setTimeout>;

const isHidden = (): boolean =>
  typeof document !== 'undefined' && document.visibilityState !== 'visible';

export class SpeechSession {
  private wantListening = false;
  /** Between a successful start() and `end`. */
  private running = false;
  /** We asked the running recogniser to stop; the next one starts, if wanted, when it has ended. */
  private stopping = false;
  /** False until the engine has proved it works here (a result, or a plain "no speech"). */
  private verified = false;
  private language: string | null = null;
  private startedAt = 0;
  /** Error reported since the last start, if any: decides how the following `end` is handled. */
  private lastError: SpeechErrorCode | null = null;
  private quietEnds: number[] = [];
  private failures = 0;
  private failingSince = 0;
  private retryTimer: Timer | null = null;
  private steadyTimer: Timer | null = null;
  private watchdog: Timer | null = null;
  private readonly now: () => number;
  private readonly isOnline: () => boolean;
  private readonly unsubscribe: Array<() => void> = [];

  constructor(
    private readonly adapter: SpeechAdapter,
    private readonly deps: SpeechSessionDeps,
  ) {
    this.now = deps.now ?? (() => performance.now());
    this.isOnline =
      deps.isOnline ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);
    this.unsubscribe.push(
      adapter.onTranscript((u) => this.onTranscript(u)),
      adapter.onError((code) => this.onError(code)),
      adapter.onEnd(() => this.onEnd()),
    );
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibility);
      window.addEventListener('online', this.onOnline);
    }
  }

  get listening(): boolean {
    return this.wantListening;
  }

  start(): void {
    if (!this.adapter.supported) {
      this.deps.runtime().openModalId('browserUnsupported');
      return;
    }
    if (this.wantListening) return;
    this.wantListening = true;
    this.quietEnds = [];
    this.failures = 0;
    this.deps.onListeningChange(true);
    this.startAdapter();
  }

  stop(): void {
    this.wantListening = false;
    this.clearTimers();
    this.works();
    this.endAdapter();
    this.deps.controller()?.cancelPendingCommand();
    this.deps.onListeningChange(false);
  }

  /** Listen with a new recogniser, e.g. after the microphone changed. Does nothing when stopped. */
  restart(): void {
    if (this.wantListening) this.endAdapter();
  }

  setLanguage(locale: string): void {
    if (locale === this.language) return;
    this.language = locale;
    this.adapter.setLanguage(locale);
    this.restart();
  }

  destroy(): void {
    this.clearTimers();
    for (const u of this.unsubscribe) u();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibility);
      window.removeEventListener('online', this.onOnline);
    }
  }

  private clearTimers(): void {
    for (const t of [this.retryTimer, this.steadyTimer, this.watchdog]) if (t) clearTimeout(t);
    this.retryTimer = this.steadyTimer = this.watchdog = null;
  }

  private startAdapter(attempt = 0): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    // While one recogniser winds down, its `end` starts the next; a hidden tab starts it on return.
    if (!this.wantListening || this.running || isHidden()) return;
    try {
      this.adapter.start();
    } catch {
      if (attempt >= START_RETRIES) this.giveUp(COPY.recognitionUnstable);
      else this.startIn(RETRY_MS, attempt + 1);
      return;
    }
    this.running = true;
    this.stopping = false;
    this.lastError = null;
    this.startedAt = this.now();
    this.signOfLife();
    if (this.failures > 0) this.steadyTimer = setTimeout(() => this.works(), STEADY_MS);
  }

  private startIn(ms: number, attempt = 0): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.startAdapter(attempt), ms);
  }

  private endAdapter(): void {
    if (!this.running || this.stopping) return;
    this.stopping = true;
    this.adapter.stop();
  }

  private giveUp(message: string): void {
    this.stop();
    this.deps.runtime().showToast('generic', message, 8000);
  }

  private signOfLife(): void {
    if (this.watchdog) clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => this.restart(), WATCHDOG_MS);
  }

  /** Errors, if there were any, are over. */
  private works(): void {
    if (this.failures > 0) this.deps.runtime().dismissToast('speechTrouble');
    this.failures = 0;
  }

  private onTranscript(u: TranscriptUpdate): void {
    this.verified = true;
    // Late results of a stopped recogniser must not move the script.
    if (!this.wantListening || this.stopping) return;
    this.quietEnds = [];
    this.works();
    this.signOfLife();
    const controller = this.deps.controller();
    if (!controller) return;
    if (u.fresh) controller.beginUtterance();
    if (u.dropped) controller.forget(u.dropped);
    controller.feedTranscript(u.text, u.isFinal);
  }

  private onError(code: SpeechErrorCode): void {
    // Expected while stopping, and in a hidden tab; `end` follows.
    if (!this.wantListening || this.stopping || isHidden()) return;
    this.lastError = code;
    const runtime = this.deps.runtime();
    switch (code) {
      case 'no-speech':
        this.verified = true; // the engine listened and heard silence: it works
        this.works();
        return;
      case 'language-not-supported':
        if (this.language === 'en-US') return this.giveUp(COPY.recognitionUnstable);
        runtime.showToast('generic', COPY.languageNotSupported, 6000);
        runtime.setLanguages({ detected: runtime.detectedLanguage, selected: 'en-US' });
        this.deps.controller()?.configureMatcher({ locale: 'en-US' });
        this.language = 'en-US';
        this.adapter.setLanguage('en-US');
        return; // onEnd restarts in English
      case 'not-allowed':
      case 'service-not-allowed':
        return this.giveUp(COPY.micDenied);
      case 'audio-capture':
        // Unplugged while reading: the next start uses whichever microphone is left.
        if (!this.verified || this.failures >= 2) this.giveUp(COPY.noMicrophone);
        return;
      case 'aborted':
        if (!isIPad() || !isStandalone()) return this.giveUp(COPY.speechTaken);
        this.stop();
        runtime.openModalId('ipadPwaBlocked');
        return;
      case 'network':
        if (this.verified) return; // a drop: onEnd tries again
        if (!this.isOnline()) return this.giveUp(COPY.speechOffline);
        break;
      default:
        if (this.verified) return;
    }
    // The very first start cannot reach a recogniser (e.g. Brave).
    this.stop();
    runtime.openModalId('browserUnsupported');
  }

  private onEnd(): void {
    const asked = this.stopping;
    this.running = false;
    this.stopping = false;
    if (this.steadyTimer) clearTimeout(this.steadyTimer);
    if (this.watchdog) clearTimeout(this.watchdog);
    if (!this.wantListening || isHidden()) return;
    if (asked || this.lastError === 'language-not-supported') return this.startAdapter();
    if (this.lastError !== null && this.lastError !== 'no-speech') return this.startAfterError();
    if (!this.verified && this.now() - this.startedAt < SILENT_FAIL_MS) {
      // Ended at once with no result and no error: silent failure (e.g. Arc).
      this.stop();
      this.deps.runtime().openModalId('browserUnsupported');
      return;
    }
    this.verified = true; // it listened for a while and timed out on silence
    this.startAfterSilence();
  }

  /** Engines time out on a long pause. Keep listening, just slower when it happens again and again. */
  private startAfterSilence(): void {
    const now = this.now();
    this.quietEnds = this.quietEnds.filter((t) => now - t < RESTART_WINDOW_MS);
    if (this.quietEnds.length >= RESTART_LIMIT) return this.startIn(QUIET_RESTART_MS);
    this.quietEnds.push(now);
    this.startAdapter();
  }

  private startAfterError(): void {
    const now = this.now();
    if (this.failures === 0) this.failingSince = now;
    this.failures++;
    const network = this.lastError === 'network';
    if (now - this.failingSince >= GIVE_UP_MS) {
      return this.giveUp(
        network && !this.isOnline() ? COPY.speechOffline : COPY.recognitionUnstable,
      );
    }
    // One short hiccup is not worth a message.
    if (this.failures === 2) {
      const message = network ? COPY.speechReconnecting : COPY.speechRestarting;
      this.deps.runtime().showToast('speechTrouble', message, Infinity);
    }
    this.startIn(Math.min(MAX_DELAY_MS, FIRST_DELAY_MS * 2 ** (this.failures - 1)));
  }

  private onOnline = (): void => {
    if (this.wantListening) this.startAdapter();
  };

  private onVisibility = (): void => {
    if (isHidden() || !this.wantListening) return;
    // Phones cut a page off the microphone while it is hidden, sometimes without an `end`.
    if (this.running && (isIOS() || isAndroid())) this.restart();
    else this.startAdapter();
  };
}
