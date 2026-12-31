// Text utilities from docs/ENGINE_SPEC.md §3.1 and §3.3.

/** Everything but letters, digits and the marks that belong to letters (Hindi and Thai vowels, tones). */
const NOT_IN_WORDS = /[^\p{L}\p{N}\p{Mn}\p{Mc}]/gu;
/**
 * Marks that recognisers leave out or that are not part of a word: Hebrew points, Arabic vowel signs,
 * marks for symbols, variation selectors.
 */
const DROPPED_MARKS =
  /[\u0591-\u05C7]|[\u0610-\u061A]|[\u064B-\u065F]|\u0670|[\u06D6-\u06ED]|[\u20D0-\u20FF]|[\uFE00-\uFE0F]|[\u{E0100}-\u{E01EF}]/gu;
const SENTENCE_END = /[.!?。！？؟]["'”’)\]]*$/u;
const LETTER = /\p{L}/gu;
const SPACELESS_SCRIPT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u30FC\p{Script=Hangul}\p{Script=Thai}\p{Script=Khmer}\p{Script=Lao}\p{Script=Myanmar}]/gu;
/** Letters and punctuation of scripts that put no spaces between words (not Hangul, which does). */
const NO_SPACES =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u30FC\p{Script=Thai}\p{Script=Khmer}\p{Script=Lao}\p{Script=Myanmar}\u3000-\u303F\uFF00-\uFFEF]/u;
const SEGMENT_LANGUAGES = new Set(['ja', 'zh', 'yue', 'th', 'km', 'lo', 'my']);

/** Lowercase, NFC-normalised letters with their marks, and digits. '' when nothing remains. */
export function cleanWord(piece: string): string {
  return piece.normalize('NFC').replace(NOT_IN_WORDS, '').replace(DROPPED_MARKS, '').toLowerCase();
}

export function isSentenceEnd(piece: string): boolean {
  return SENTENCE_END.test(piece);
}

export function languageOf(locale: string | undefined): string | undefined {
  if (!locale) return undefined;
  return locale.split(/[-_]/)[0]?.toLowerCase();
}

/**
 * True when the text should be run through a word segmenter: the locale's language is one that
 * writes without spaces, or (locale unknown) more than 30 % of the letters belong to such a script.
 */
export function needsSegmentation(text: string, locale?: string): boolean {
  const lang = languageOf(locale);
  if (lang !== undefined) return SEGMENT_LANGUAGES.has(lang);
  const letters = text.match(LETTER)?.length ?? 0;
  if (letters === 0) return false;
  const spaceless = text.match(SPACELESS_SCRIPT)?.length ?? 0;
  return spaceless / letters > 0.3;
}

/**
 * Whether a space belongs between two neighbouring words. Chinese, Japanese, Thai and similar scripts
 * are cut into words for matching, but written without spaces.
 */
export function needsSpaceBetween(a: string, b: string): boolean {
  const last = [...a].pop();
  const [first] = b;
  return !(last && first && NO_SPACES.test(last) && NO_SPACES.test(first));
}

const OPENERS = new Set(['[', '(', '{', '"', '“', "'", '‘', '«', '「', '『', '（', '【']);

/**
 * Splits text into space-separated word pieces using Intl.Segmenter when needed; otherwise
 * returns the text unchanged. Punctuation is kept attached to the neighbouring word so that
 * sentence ends and [notes] survive segmentation: opening brackets/quotes attach to the next
 * word, everything else to the previous one.
 */
export function segmentIfNeeded(text: string, locale?: string): string {
  if (!needsSegmentation(text, locale)) return text;
  const segmenter = new Intl.Segmenter(locale ?? 'und', { granularity: 'word' });
  const pieces: string[] = [];
  let pending = '';
  for (const seg of segmenter.segment(text)) {
    const s = seg.segment;
    if (seg.isWordLike) {
      pieces.push(pending + s);
      pending = '';
      continue;
    }
    if (s.trim() === '') continue;
    for (const ch of s) {
      if (OPENERS.has(ch) || pieces.length === 0) pending += ch;
      else pieces[pieces.length - 1] += ch;
    }
  }
  if (pending !== '') pieces.push(pending);
  return pieces.join(' ');
}

/** Spoken text → cleaned tokens (empty ones dropped). */
export function splitSpoken(transcript: string, locale?: string): string[] {
  return segmentIfNeeded(transcript, locale)
    .split(/\s+/u)
    .map(cleanWord)
    .filter((w) => w.length > 0);
}
