// Imperative DOM controller for the prompter (spec §6.3). React never re-renders per word.
import {
  Matcher,
  commandTargetIndex,
  firstSpeakable,
  lastSpeakable,
  navigateParagraph,
  nextSpeakable,
  prevSpeakable,
} from '@gotoprompter/prompter-core';
import type { CommandName, MatchResult, ScriptToken } from '@gotoprompter/prompter-core';
import { prefersReducedMotion } from '../platform';
import type { Settings } from '../state/settings';
import { watchHandScroll } from './hand-scroll';
import { installTapDelegation, renderTokens } from './render-tokens';
import { GLIDE, Spring, TRAVEL } from './spring';
import { VoiceCommandGate } from './voice-command-gate';

export interface ControllerOptions {
  container: HTMLElement;
  scrollEl: HTMLElement;
  getSettings: () => Settings;
  onIndexChange: (index: number) => void;
  onTap?: (index: number) => void;
  /** A voice command was executed (after confirmation). The place in the script has changed already. */
  onCommand?: (command: CommandName) => void;
}

/** `pending`: the words may be a command and wait for confirmation. */
export type FeedResult = { command: CommandName } | { type: 'pending' } | MatchResult;

export interface MatcherConfig {
  locale?: string;
}

/** Fading this many words at once would freeze the page: farther jumps change them without a fade. */
const MAX_FADING_WORDS = 100;

export class PrompterController {
  private tokensValue: ScriptToken[] = [];
  private spans: HTMLElement[] = [];
  private matcher: Matcher | null = null;
  private readonly commands = new VoiceCommandGate((command) => this.runCommand(command));
  private prevIndex = 0;
  private locale: string | undefined;
  /** What the recogniser reported last for the current utterance. */
  private lastTranscript = '';
  /** The reader is moving the text; nothing pulls it back until it rests. */
  private movedByHand = false;
  private spring: Spring | null = null;
  private raf = 0;
  private fadeRaf = 0;
  private readonly uninstall: Array<() => void>;

  constructor(private readonly opts: ControllerOptions) {
    this.uninstall = [
      installTapDelegation(
        opts.container,
        () => this.tokensValue,
        (i) => {
          this.setIndex(i);
          opts.onTap?.(i);
        },
      ),
      watchHandScroll(opts.scrollEl, {
        onMove: () => {
          this.movedByHand = true;
          this.dropWaitingCommand();
          this.cancelAnimation();
        },
        onRest: () => this.continueFromActiveLine(),
      }),
    ];
  }

  get tokens(): ScriptToken[] {
    return this.tokensValue;
  }

  get index(): number {
    return this.matcher?.currentIndex ?? 0;
  }

  get finished(): boolean {
    return this.matcher?.isFinished() ?? true;
  }

  load(tokens: ScriptToken[], config: MatcherConfig = {}): void {
    this.tokensValue = tokens;
    this.locale = config.locale;
    this.spans = renderTokens(this.opts.container, tokens);
    this.buildMatcher(firstSpeakable(tokens));
    this.prevIndex = this.index;
    this.applyClasses(0, tokens.length - 1);
    this.opts.onIndexChange(this.index);
  }

  /** Rebuild the matcher (lookahead or locale change) keeping the current index. */
  configureMatcher(config: MatcherConfig = {}): void {
    if (config.locale !== undefined) this.locale = config.locale;
    if (!this.matcher) return;
    this.buildMatcher(this.index);
  }

  private buildMatcher(index: number): void {
    const settings = this.opts.getSettings();
    this.matcher = new Matcher(this.tokensValue, {
      lookaheadWords: settings.lookaheadWords,
      ...(this.locale ? { locale: this.locale } : {}),
    });
    // The recogniser goes on with the same transcript; its words were read before this.
    this.matcher.noteHeard(this.lastTranscript);
    this.matcher.setIndex(index);
    this.commands.cancel();
    this.commands.setLocale(this.locale);
  }

  setIndex(i: number, opts: { animate?: boolean } = {}): void {
    if (!this.matcher) return;
    this.dropWaitingCommand();
    this.movedByHand = false;
    const max = Math.max(0, this.tokensValue.length - 1);
    this.matcher.setIndex(Math.min(Math.max(0, i), max));
    this.afterIndexChange(opts);
  }

  /** The reader's hand wins. The words of the command belong to what was said before it. */
  private dropWaitingCommand(): void {
    if (this.commands.waiting) this.matcher?.noteHeard(this.lastTranscript);
    this.commands.cancel();
  }

  /** Move to the previous/next speakable token (ArrowUp/ArrowDown). */
  step(dir: 1 | -1): void {
    if (!this.matcher) return;
    const cur = this.index;
    const target =
      dir === 1
        ? nextSpeakable(this.tokensValue, cur + 1)
        : prevSpeakable(this.tokensValue, cur - 1);
    if (target < 0 || target >= this.tokensValue.length) return;
    this.setIndex(target);
  }

  restart(): void {
    this.setIndex(0);
  }

  navigateParagraph(dir: 1 | -1): void {
    this.setIndex(navigateParagraph(this.tokensValue, this.index, dir));
  }

  /** The recogniser started over: what it reports next does not continue the last transcript. */
  beginUtterance(): void {
    this.lastTranscript = '';
    this.matcher?.beginUtterance();
    this.commands.beginUtterance();
  }

  /** These words no longer stand at the start of the transcript. */
  forget(prefix: string): void {
    this.commands.forget(this.matcher?.forget(prefix) ?? 0);
  }

  /**
   * Feed a recognition update. Returns the command executed, `pending` while a command waits
   * for confirmation, or the match result.
   * Voice commands are only detected when enabled in settings (spec §7.3).
   */
  feedTranscript(text: string, isFinal = false): FeedResult {
    if (!this.matcher) return { type: 'none' };
    this.lastTranscript = text;
    // While the reader moves the text, words neither move the script nor count later.
    if (this.movedByHand) {
      this.matcher.noteHeard(text);
      return { type: 'none' };
    }
    if (this.opts.getSettings().voiceCommandsEnabled) {
      const heard = this.commands.hear(text, isFinal, this.tokensValue, this.index);
      if (heard === 'waiting') return { type: 'pending' };
      if (heard !== 'speech') return this.runCommand(heard.run);
    } else {
      this.commands.cancel();
    }
    const result = this.matcher.feedTranscript(text);
    if (result.type === 'near' || result.type === 'jump') this.afterIndexChange({});
    return result;
  }

  private runCommand(command: CommandName): { command: CommandName } {
    this.matcher?.noteHeard(this.lastTranscript);
    const target = commandTargetIndex(command, this.tokensValue, this.index);
    if (target !== this.index) this.setIndex(target);
    this.opts.onCommand?.(command);
    return { command };
  }

  /** Drop a command that is waiting for confirmation (listening stopped). */
  cancelPendingCommand(): void {
    this.commands.cancel();
  }

  /** Used by the autoscroller: set the index without clearing anything else. */
  setIndexFromScroller(i: number): void {
    if (!this.matcher || this.movedByHand) return;
    this.matcher.setIndex(i);
    this.afterIndexChange({});
  }

  /** The reader let go of the text: go on from the line that now sits on the active line. */
  private continueFromActiveLine(): void {
    if (!this.movedByHand) return;
    this.movedByHand = false;
    if (!this.matcher) return;
    const line = this.lineAtActiveLine();
    // Still on the line that is being read, e.g. after a tiny movement: keep the word.
    if (!line || Math.abs((this.spans[this.index]?.offsetTop ?? -9) - line.top) < 2) return;
    this.matcher.setIndex(line.firstWord);
    this.updateHighlight();
    this.opts.onIndexChange(this.index);
  }

  private lineAtActiveLine(): { firstWord: number; top: number } | null {
    const shown = this.spans.filter((_, i) => this.tokensValue[i]!.kind === 'word');
    if (shown.length === 0) return null;
    const el = this.opts.scrollEl;
    const y = el.scrollTop + (el.clientHeight * this.opts.getSettings().activeLinePosition) / 100;
    // First word at or below the active line …
    let lo = 0;
    let hi = shown.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (shown[mid]!.offsetTop < y) lo = mid + 1;
      else hi = mid;
    }
    // … unless the line above is nearer.
    const above = lo > 0 ? shown[lo - 1]!.offsetTop : -Infinity;
    if (y - above < Math.abs(shown[lo]!.offsetTop - y)) lo--;
    const top = shown[lo]!.offsetTop;
    while (lo > 0 && Math.abs(shown[lo - 1]!.offsetTop - top) < 2) lo--;
    const first = nextSpeakable(this.tokensValue, Number(shown[lo]!.dataset['i']));
    // Only notes from here on: the last word before them.
    const end = this.tokensValue.length;
    return { firstWord: first < end ? first : Math.max(0, lastSpeakable(this.tokensValue)), top };
  }

  private afterIndexChange(opts: { animate?: boolean }): void {
    this.updateHighlight();
    this.scrollToCurrent(opts);
    this.opts.onIndexChange(this.index);
  }

  updateHighlight(): void {
    const index = this.index;
    const lo = Math.min(this.prevIndex, index);
    const hi = Math.max(this.prevIndex, index);
    if (hi - lo > MAX_FADING_WORDS) this.changeWithoutFade();
    this.applyClasses(lo, hi);
    this.prevIndex = index;
  }

  private changeWithoutFade(): void {
    const list = this.opts.container.classList;
    list.add('vp-no-fade');
    cancelAnimationFrame(this.fadeRaf);
    // Two frames: the new look must have been drawn once before fades are allowed again.
    this.fadeRaf = requestAnimationFrame(() => {
      this.fadeRaf = requestAnimationFrame(() => list.remove('vp-no-fade'));
    });
  }

  private applyClasses(lo: number, hi: number): void {
    const index = this.index;
    for (let i = Math.max(0, lo); i <= Math.min(hi, this.spans.length - 1); i++) {
      const t = this.tokensValue[i];
      const span = this.spans[i];
      if (!t || !span || t.skip) continue;
      span.classList.remove('vp-word-past', 'vp-word-current', 'vp-word-future');
      span.classList.add(
        i < index ? 'vp-word-past' : i === index ? 'vp-word-current' : 'vp-word-future',
      );
    }
  }

  scrollToCurrent(opts: { animate?: boolean } = {}): void {
    const span = this.spans[this.index];
    if (!span || this.movedByHand) return;
    const settings = this.opts.getSettings();
    const el = this.opts.scrollEl;
    const target = Math.max(
      0,
      span.offsetTop - (el.clientHeight * settings.activeLinePosition) / 100,
    );
    const animate = (opts.animate ?? settings.smoothAnimations) && !prefersReducedMotion();
    if (animate) {
      this.glideTo(target);
    } else {
      this.cancelAnimation();
      el.scrollTop = target;
    }
  }

  private glideTo(target: number): void {
    const el = this.opts.scrollEl;
    const spring = (this.spring ??= new Spring(el.scrollTop));
    spring.target = target;
    const far = Math.abs(target - spring.position) > el.clientHeight / 2;
    spring.frequency = far ? TRAVEL : GLIDE;
    if (this.raf) return;
    let last = performance.now();
    const frame = (now: number): void => {
      // After a hiccup the text goes on from where it was instead of leaping.
      spring.advance(Math.min(Math.max(now - last, 1), 50) / 1000);
      last = now;
      if (spring.settled) {
        el.scrollTop = spring.target;
        this.cancelAnimation();
        return;
      }
      el.scrollTop = spring.position;
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  private cancelAnimation(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.spring = null;
  }

  destroy(): void {
    this.commands.cancel();
    this.cancelAnimation();
    cancelAnimationFrame(this.fadeRaf);
    for (const uninstall of this.uninstall) uninstall();
    this.opts.container.replaceChildren();
    this.tokensValue = [];
    this.spans = [];
    this.matcher = null;
  }
}
