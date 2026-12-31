// Stopwords from docs/ENGINE_SPEC.md §9.
import { languageOf } from './text.js';

export const STOPWORDS_GENERIC: ReadonlySet<string> = new Set([
  'a',
  'an',
  'the',
  'and',
  'or',
  'of',
  'to',
  'in',
  'is',
  'it',
  'you',
  'i',
  'we',
  'on',
  'at',
  'for',
]);

export const STOPWORDS_EN: ReadonlySet<string> = new Set([
  'the',
  'be',
  'to',
  'of',
  'and',
  'a',
  'in',
  'that',
  'have',
  'i',
  'it',
  'for',
  'not',
  'on',
  'with',
  'he',
  'as',
  'you',
  'do',
  'at',
  'this',
  'but',
  'his',
  'by',
  'from',
  'they',
  'we',
  'say',
  'her',
  'she',
  'or',
  'an',
  'will',
  'my',
  'one',
  'all',
  'would',
  'there',
  'their',
  'what',
  'so',
  'up',
  'out',
  'if',
  'about',
  'who',
  'get',
  'which',
  'go',
  'me',
  'when',
  'make',
  'can',
  'like',
  'time',
  'no',
  'just',
  'him',
  'know',
  'take',
  'is',
  'are',
  'was',
  'were',
]);

export const DEFAULT_STOPWORDS: ReadonlySet<string> = new Set([
  ...STOPWORDS_EN,
  ...STOPWORDS_GENERIC,
]);

const FILLER_COUNT = 3;
const FILLER_SHARE = 0.006;
const FILLER_LETTERS = 5;

/**
 * The words of a script that say little about where somebody is reading. English has a list. In every other
 * language they are the short words the script itself uses again and again: "vous", "et", "der", "que".
 */
export function stopwordsOf(
  words: readonly string[],
  locale: string | undefined,
): ReadonlySet<string> {
  if ((languageOf(locale) ?? 'en') === 'en') return DEFAULT_STOPWORDS;
  const counts = new Map<string, number>();
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  const often = Math.max(FILLER_COUNT, words.length * FILLER_SHARE);
  return new Set(words.filter((w) => w.length <= FILLER_LETTERS && counts.get(w)! >= often));
}

export function isStopword(word: string, set: ReadonlySet<string> = DEFAULT_STOPWORDS): boolean {
  return set.has(word);
}
