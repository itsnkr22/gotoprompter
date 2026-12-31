// Public API — docs/ENGINE_SPEC.md §1.

/** Revision of docs/ENGINE_SPEC.md this package implements. Bumped when the spec changes. */
export const ENGINE_SPEC_VERSION = 3;

export type {
  AutoScrollMode,
  AutoScrollerOptions,
  CommandName,
  CommandPhrases,
  CommandResult,
  CommandState,
  LanguageEntry,
  MatchResult,
  MatcherOptions,
  ScriptToken,
  TokenKind,
  TokenizeOptions,
} from './types.js';

export { tokenize } from './tokenizer.js';
export { Matcher, isSimilar, SPOKEN_TAIL, REREAD_WINDOW, FAR_DISTANCE } from './matcher.js';
export {
  CommandVocabulary,
  detectCommand,
  commandTargetIndex,
  createCommandState,
} from './commands.js';
export type { CommandPhrase } from './commands.js';
export { COMMAND_PHRASES, commandLanguage, commandPhrases } from './command-phrases.js';
export {
  AutoScroller,
  wordCost,
  DEFAULT_SOUND_HOLD_MS,
  CHARS_PER_WORD,
  MIN_WORD_COST,
  EMPTY_WORD_COST,
} from './autoscroller.js';
export {
  paragraphBoundaries,
  navigateParagraph,
  navigateSentence,
  sentenceStarts,
  firstSpeakable,
  lastSpeakable,
  nextSpeakable,
  prevSpeakable,
} from './navigation.js';
export {
  cleanWord,
  splitSpoken,
  segmentIfNeeded,
  needsSegmentation,
  needsSpaceBetween,
  isSentenceEnd,
  languageOf,
} from './text.js';
export {
  LANGUAGES_AUTO,
  LANGUAGES_MANUAL,
  ALL_LANGUAGES,
  ISO_TO_LOCALE,
  ISO3_TO_ISO1,
  DEFAULT_LOCALE,
  resolveLanguage,
  languageById,
  regionalVariant,
  LANGUAGE_COUNT,
} from './languages.js';
export {
  STOPWORDS_EN,
  STOPWORDS_GENERIC,
  DEFAULT_STOPWORDS,
  isStopword,
  stopwordsOf,
} from './stopwords.js';
export { replayScenario } from './harness.js';
export type { Scenario, ScenarioEvent, ScenarioOptions, ReplayResult } from './harness.js';
