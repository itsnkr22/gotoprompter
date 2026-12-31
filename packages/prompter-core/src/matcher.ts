// Matcher from docs/ENGINE_SPEC.md §4.
import { nextSpeakable } from './navigation.js';
import { stopwordsOf } from './stopwords.js';
import { needsSegmentation, splitSpoken } from './text.js';
import type { MatchResult, MatcherOptions, ScriptToken } from './types.js';

/** At most this many of the newest unused spoken words are compared with the script per update. */
export const SPOKEN_TAIL = 10;
/** Script words before the reading position in which a re-read is recognised. */
export const REREAD_WINDOW = 14;
/** Jumps farther than this need more evidence, backward ones the most. */
export const FAR_DISTANCE = 40;

// §4.2 — what a matched word is worth, and what a gap in the match costs.
const WORD = 1;
const STOPWORD = 0.5;
const SIMILAR = 0.6;
const SUBSTITUTED = 0.3;
const EXTRA_SPOKEN = 0.2;
const UNUSED_EDGE = 0.15;
const MAX_UNUSED_EDGE = 2;
const MAX_SPOKEN_GAP = 4;
const MAX_SPOKEN_PER_WORD = 5;
const MAX_WORDS_PER_SPOKEN = 4;
/** An advance needs at least this score. */
const MIN_ADVANCE = 0.2;
// §4.3 — evidence a jump needs, and how many places are looked at per update.
const JUMP_NEAR = 2.5;
const JUMP_FAR_FORWARD = 3;
const JUMP_FAR_BACKWARD = 3.3;
const MAX_CANDIDATES = 60;
/** §4.4 — where words are cut out of running text, the end is this many letters instead of a word. */
const LAST_LETTERS = 10;
const EPSILON = 1e-9;

/** In-order matches between spoken words and script words; positions are ordinals of speakable words. */
interface Chain {
  score: number;
  /** Script ordinals of the first and last matched word. */
  start: number;
  end: number;
  /** Index of the last matched spoken word. */
  last: number;
  pairs: number;
}

interface Cell {
  score: number;
  start: number;
  pairs: number;
}

/** Same word but for a slip of the recogniser: plural, ending, spelling variant. */
export function isSimilar(a: string, b: string): boolean {
  const la = a.length;
  const lb = b.length;
  if (la < 4 || lb < 4 || a[0] !== b[0]) return false;
  const max = Math.min(la, lb) >= 8 ? 2 : 1;
  if (Math.abs(la - lb) > max) return false;
  let prev = Array.from({ length: lb + 1 }, (_, j) => j);
  for (let i = 1; i <= la; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= lb; j++) {
      const d = Math.min(
        prev[j]! + 1,
        cur[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      cur.push(d);
      if (d < best) best = d;
    }
    if (best > max) return false;
    prev = cur;
  }
  return prev[lb]! <= max;
}

export class Matcher {
  readonly tokens: readonly ScriptToken[];
  /** Next token to be spoken; equals tokens.length when finished. */
  currentIndex = 0;

  private readonly opts: MatcherOptions;
  private readonly stopwords: ReadonlySet<string>;
  /** Speakable words, and for every token index how many of them come before it. */
  private readonly words: string[] = [];
  private readonly tokenOf: number[] = [];
  private readonly ordinals: Int32Array;
  private readonly positions = new Map<string, number[]>();
  /** Spoken words of the newest transcript, and how many of them are already used up. */
  private heard: string[] = [];
  private used = 0;
  /** The reader's voice made the last move, not a tap, a key or a command. */
  private reading = false;

  constructor(tokens: readonly ScriptToken[], opts: MatcherOptions) {
    this.tokens = tokens;
    this.opts = { ...opts, lookaheadWords: clampLookahead(opts.lookaheadWords) };
    this.ordinals = new Int32Array(tokens.length + 1);
    for (const t of tokens) {
      this.ordinals[t.index] = this.words.length;
      if (t.skip || t.clean === '') continue;
      const list = this.positions.get(t.clean);
      if (list) list.push(this.words.length);
      else this.positions.set(t.clean, [this.words.length]);
      this.words.push(t.clean);
      this.tokenOf.push(t.index);
    }
    this.ordinals[tokens.length] = this.words.length;
    this.stopwords = opts.stopwords ?? stopwordsOf(this.words, opts.locale);
    this.setIndex(0);
  }

  get lookaheadWords(): number {
    return this.opts.lookaheadWords;
  }

  isFinished(): boolean {
    return this.currentIndex >= this.tokens.length;
  }

  /** Clamp, then advance past skipped tokens. Words heard before the move no longer count. */
  setIndex(i: number): void {
    this.currentIndex = nextSpeakable(this.tokens, Math.max(0, i));
    this.used = this.heard.length;
    this.reading = false;
  }

  restart(): void {
    this.setIndex(0);
  }

  /** The recogniser starts a new transcript: the next one does not continue the previous one. */
  beginUtterance(): void {
    this.heard = [];
    this.used = 0;
  }

  /** The recogniser dropped these words from the start of its transcript. Returns how many. */
  forget(prefix: string): number {
    const count = Math.min(splitSpoken(prefix, this.opts.locale).length, this.heard.length);
    this.heard = this.heard.slice(count);
    this.used = Math.max(0, this.used - count);
    return count;
  }

  /** Take note of a transcript without matching it (it was a voice command). */
  noteHeard(transcript: string): void {
    this.take(splitSpoken(transcript, this.opts.locale));
    this.used = this.heard.length;
  }

  /** Feed the newest transcript (interim + final text of the current utterance). */
  feedTranscript(transcript: string): MatchResult {
    // After the last word only going back is possible, e.g. for a second take of the ending.
    const still: MatchResult = this.isFinished() ? { type: 'finished' } : { type: 'none' };
    this.take(splitSpoken(transcript, this.opts.locale));
    // `used` is past the end while the recogniser takes back words it had already reported.
    const from = Math.max(this.used, this.heard.length - SPOKEN_TAIL);
    const spoken = this.heard.slice(from);
    if (spoken.length === 0) return still;
    const here = this.ordinals[this.currentIndex]!;
    const reach = here + this.opts.lookaheadWords + spoken.length;
    const ahead = this.align(spoken, here, Math.min(this.words.length, reach), here);
    const behind = this.align(spoken, Math.max(0, here - REREAD_WINDOW), here, null);
    if (ahead && ahead.score >= MIN_ADVANCE - EPSILON && !isReread(ahead, behind, here)) {
      this.moveTo(ahead.end + 1);
      this.used = from + ahead.last + 1;
      return { type: 'near', index: this.currentIndex };
    }
    if (this.reading && this.isLastWord(spoken, behind, here)) {
      this.moveTo(this.words.length);
      this.used = this.heard.length;
      return { type: 'near', index: this.currentIndex };
    }
    if (this.opts.wholeScript === false) return still;
    const target = this.findElsewhere(behind, here);
    if (target === null) return still;
    const left = this.currentIndex;
    this.moveTo(target);
    this.used = this.heard.length;
    return { type: 'jump', index: this.currentIndex, from: left };
  }

  /**
   * §4.4 — only the last word is left, and something was heard instead of it: at least half as long, and not
   * something read before, unless that led up to the last word again.
   */
  private isLastWord(spoken: readonly string[], behind: Chain | null, here: number): boolean {
    const left = this.words.slice(here, here + LAST_LETTERS + 1).join('').length;
    const spaceless = needsSegmentation('', this.opts.locale);
    if (here !== this.words.length - 1 && !(spaceless && left > 0 && left <= LAST_LETTERS))
      return false;
    if (behind && behind.end + 1 !== here) return false;
    const heard = spoken.slice(behind ? behind.last + 1 : 0).join('').length;
    return heard > 0 && heard * 2 >= left;
  }

  private moveTo(ordinal: number): void {
    this.currentIndex = this.tokenOf[ordinal] ?? this.tokens.length;
    this.reading = true;
  }

  private value(word: string): number {
    return word.length <= 1 || this.stopwords.has(word) ? STOPWORD : WORD;
  }

  // §4.1 — keep `used` on the same word when the recogniser revises or restarts its transcript
  private take(next: string[]): void {
    const old = this.heard;
    if (startsOver(old, next)) {
      this.used = 0;
    } else if (this.used > 0 && this.used <= old.length) {
      const lastUsed = old[this.used - 1]!;
      if (next[this.used - 1] !== lastUsed) {
        const shift = [-1, 1, -2, 2].find((d) => next[this.used - 1 + d] === lastUsed);
        if (shift !== undefined) this.used += shift;
      }
    }
    this.heard = next;
  }

  /**
   * §4.2 — best chain of in-order matches between the spoken words and script words [lo, hi).
   * With `from`, script words skipped between it and the first match cost.
   */
  private align(
    spoken: readonly string[],
    lo: number,
    hi: number,
    from: number | null,
  ): Chain | null {
    const width = hi - lo;
    const count = spoken.length;
    if (width <= 0 || count === 0) return null;
    const lookahead = this.opts.lookaheadWords;
    const skipped = Math.min(1, 1.5 / lookahead); // price of one skipped script word
    const cells: (Cell | undefined)[] = new Array((count + 1) * (width + 1));
    let best: Chain | null = null;
    for (let i = 1; i <= count; i++) {
      for (let j = 1; j <= width; j++) {
        const match = this.matchAt(spoken, i, lo, j);
        if (!match) continue;
        const { value, i: pi, j: pj } = match; // pi, pj: spoken and script words before this match
        const swapped = from === null ? 0 : Math.min(pi, pj);
        const skips = from === null ? 0 : pj - swapped;
        let cell: Cell = {
          score:
            value -
            (swapped * SUBSTITUTED + skips * skipped) -
            Math.min(MAX_UNUSED_EDGE, pi - swapped) * UNUSED_EDGE,
          start: lo + pj,
          pairs: 1,
        };
        for (let x = pi; x >= 1 && pi - x <= MAX_SPOKEN_GAP; x--) {
          for (let y = pj; y >= 1 && pj - y <= lookahead; y--) {
            const previous = cells[x * (width + 1) + y];
            if (!previous) continue;
            const both = Math.min(pi - x, pj - y);
            const score =
              previous.score +
              value -
              both * SUBSTITUTED -
              (pi - x - both) * EXTRA_SPOKEN -
              (pj - y - both) * skipped;
            if (score > cell.score + EPSILON) {
              cell = { score, start: previous.start, pairs: previous.pairs + 1 };
            }
          }
        }
        cells[i * (width + 1) + j] = cell;
        const score = cell.score - Math.min(MAX_UNUSED_EDGE, count - i) * UNUSED_EDGE;
        if (!best || score > best.score + EPSILON) {
          best = { score, start: cell.start, end: lo + j - 1, last: i - 1, pairs: cell.pairs };
        }
      }
    }
    return best;
  }

  /**
   * Does the match end with spoken word i and script word j (1-based)? One word may also equal several
   * joined ones ("voice following" = "voice-following"), which covers compounds and segmentation.
   */
  private matchAt(
    spoken: readonly string[],
    i: number,
    lo: number,
    j: number,
  ): { value: number; i: number; j: number } | null {
    const said = spoken[i - 1]!;
    const word = this.words[lo + j - 1]!;
    if (said === word) return { value: this.value(word), i: i - 1, j: j - 1 };
    if (word.length > said.length && word.endsWith(said)) {
      let joined = said;
      for (let k = 2; k <= MAX_SPOKEN_PER_WORD && i - k >= 0; k++) {
        joined = spoken[i - k]! + joined;
        if (joined.length >= word.length) {
          if (joined === word) return { value: this.value(word), i: i - k, j: j - 1 };
          break;
        }
      }
    } else if (said.length > word.length && said.endsWith(word)) {
      let joined = word;
      for (let k = 2; k <= MAX_WORDS_PER_SPOKEN && j - k >= 0; k++) {
        joined = this.words[lo + j - k]! + joined;
        if (joined.length >= said.length) {
          if (joined === said) return { value: this.value(said), i: i - 1, j: j - k };
          break;
        }
      }
    }
    if (isSimilar(said, word)) return { value: this.value(word) * SIMILAR, i: i - 1, j: j - 1 };
    return null;
  }

  /** §4.3 — the ordinal to continue from when the new words belong elsewhere in the script. */
  private findElsewhere(behind: Chain | null, here: number): number | null {
    const heard = this.heard;
    if (heard.length - this.used < 2) return null;
    const spoken = heard.slice(Math.max(this.used - 1, 0, heard.length - SPOKEN_TAIL));
    if (spoken.length < 3) return null;
    let best: { target: number; rank: number; distance: number; score: number } | null = null;
    for (const p of this.candidates(spoken, here)) {
      const lo = Math.max(0, p - SPOKEN_TAIL);
      const chain = this.align(spoken, lo, Math.min(this.words.length, p + 5), null);
      if (!chain || chain.pairs < 3) continue;
      const trailing = spoken.length - 1 - chain.last;
      const target = chain.end + 1;
      const distance = Math.abs(target - here);
      if (trailing > 1 || distance <= 1) continue;
      const needed =
        distance <= FAR_DISTANCE ? JUMP_NEAR : target > here ? JUMP_FAR_FORWARD : JUMP_FAR_BACKWARD;
      if (chain.score + trailing * UNUSED_EDGE < needed - EPSILON) continue;
      const rank = chain.score - Math.min(0.45, distance / 400); // the nearest place wins a tie
      const better =
        !best ||
        rank > best.rank + EPSILON ||
        (rank > best.rank - EPSILON && distance < best.distance);
      if (better) best = { target, rank, distance, score: chain.score };
    }
    if (!best) return null;
    // The same words fit what was just read at least as well: the reader is still here.
    if (behind && behind.end + 1 === here && behind.score >= best.score - EPSILON) return null;
    return best.target;
  }

  /** Places where one of the last spoken words occurs, the rarest words first. */
  private candidates(spoken: readonly string[], here: number): number[] {
    const recent = [...new Set(spoken.slice(-5).reverse())]
      .filter((w) => w.length > 1 && !this.stopwords.has(w) && this.positions.has(w))
      .map((w) => this.positions.get(w)!)
      .sort((a, b) => a.length - b.length);
    const out = new Map<number, number>();
    let left = MAX_CANDIDATES;
    for (const all of recent) {
      if (left <= 0) break;
      const places =
        all.length <= left
          ? all
          : [...all]
              .sort((a, b) => Math.abs(a - here) - Math.abs(b - here) || a - b)
              .slice(0, left);
      for (const p of places) if (!out.has(p >> 2)) out.set(p >> 2, p);
      left -= places.length;
    }
    return [...out.values()];
  }
}

/** The recogniser began a new transcript without the host noticing: hardly anything of the old one is left. */
function startsOver(old: readonly string[], next: readonly string[]): boolean {
  if (next.length === 0 || next.length > old.length) return false;
  const start = Math.min(next.length, 3);
  let same = 0;
  for (let i = 0; i < start; i++) if (next[i] === old[i]) same++;
  return same === 0 || (next.length * 2 < old.length && same < 3);
}

/** The new words match what was just read as well as what comes next: a repeat, not progress. */
function isReread(ahead: Chain, behind: Chain | null, here: number): boolean {
  if (!behind || behind.score < ahead.score - EPSILON) return false;
  return ahead.start > here || (behind.pairs > 1 && ahead.pairs < behind.pairs);
}

function clampLookahead(n: number): number {
  if (!Number.isFinite(n)) return 5;
  return Math.min(10, Math.max(1, Math.round(n)));
}
