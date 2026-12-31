// Voice commands from docs/ENGINE_SPEC.md §5.
import { commandPhrases } from './command-phrases.js';
import { isSimilar } from './matcher.js';
import { lastSpeakable, navigateParagraph, navigateSentence } from './navigation.js';
import { splitSpoken } from './text.js';
import type {
  CommandName,
  CommandPhrases,
  CommandResult,
  CommandState,
  ScriptToken,
} from './types.js';

export interface CommandPhrase {
  command: CommandName;
  /** The words as spoken, e.g. ['go', 'to', 'the', 'end']. */
  words: string[];
}

/** Shorter words have to be right: "go back" is not "go black". */
const SIMILAR_LETTERS = 5;

/**
 * The same words, but long ones may end differently. In running speech recognisers bend a command to fit
 * the sentence before it: "folge der Maus" becomes "folgt der Maus", "frase siguiente" "frases siguiente".
 */
function isAlmost(said: readonly string[], phrase: readonly string[]): boolean {
  return (
    said.length === phrase.length &&
    said.every((word, i) => {
      const wanted = phrase[i]!;
      if (word === wanted) return true;
      return Math.min(word.length, wanted.length) >= SIMILAR_LETTERS && isSimilar(word, wanted);
    })
  );
}

/**
 * The phrases of one language, ready to be compared with what was said. Words are compared without the
 * spaces between them, because recognisers cut words differently, above all in Chinese, Japanese and Thai.
 */
export class CommandVocabulary {
  private readonly phrases = new Map<string, { command: CommandName; lastWord: string }>();
  /** Those of two or more words, the longest first; a single word has to be right. */
  private readonly phrasesInWords: CommandPhrase[] = [];
  private readonly longest: number;

  constructor(
    phrases: CommandPhrases = commandPhrases(),
    readonly locale?: string,
  ) {
    for (const command of Object.keys(phrases) as CommandName[]) {
      for (const phrase of phrases[command] ?? []) {
        const words = splitSpoken(phrase, locale);
        const joined = words.join('');
        // The same words for two commands: the first one has them.
        if (!joined || this.phrases.has(joined)) continue;
        this.phrases.set(joined, { command, lastWord: words[words.length - 1]! });
        if (words.length > 1) this.phrasesInWords.push({ command, words });
      }
    }
    this.phrasesInWords.sort((a, b) => b.words.join('').length - a.words.join('').length);
    this.longest = Math.max(0, ...[...this.phrases.keys()].map((p) => p.length));
  }

  /**
   * The command these cleaned spoken words END with, or null. The longest phrase wins, and one that was said
   * exactly wins over one that was said almost.
   */
  match(words: readonly string[]): CommandPhrase | null {
    let found: CommandPhrase | null = null;
    let joined = '';
    for (let i = words.length - 1; i >= 0; i--) {
      joined = words[i]! + joined;
      if (joined.length > this.longest) break;
      const phrase = this.phrases.get(joined);
      if (phrase) found = { command: phrase.command, words: words.slice(i) };
    }
    if (found) return found;
    for (const phrase of this.phrasesInWords) {
      const said = words.slice(-phrase.words.length);
      if (isAlmost(said, phrase.words)) return { command: phrase.command, words: said };
    }
    return null;
  }

  /** How many commands in a row these words end with. */
  countAtEnd(words: readonly string[]): number {
    let count = 0;
    let end = words.length;
    for (;;) {
      const phrase = this.match(words.slice(0, end));
      if (!phrase) return count;
      count++;
      end -= phrase.words.length;
    }
  }

  /** Does a text say this phrase, or another one for the same command with the same last word? */
  isSaidIn(text: readonly string[], phrase: CommandPhrase): boolean {
    const spoken = phrase.words.join('');
    const lastWord = phrase.words[phrase.words.length - 1];
    for (let i = 0; i < text.length; i++) {
      if (isAlmost(text.slice(i, i + phrase.words.length), phrase.words)) return true;
      let joined = '';
      for (let j = i; j < text.length; j++) {
        joined += text[j]!;
        if (joined.length > this.longest) break;
        if (joined === spoken) return true;
        const other = this.phrases.get(joined);
        if (other?.command === phrase.command && other.lastWord === lastWord) return true;
      }
    }
    return false;
  }
}

/** Spoken words of the script around the reading position in which command words count as script text. */
const CONFLICT_BEFORE = 5; // plus the length of the phrase
const CONFLICT_AFTER = 10;

/** Up to `count` words that are read aloud, going from token `from` in direction `step`. */
function wordsAround(
  tokens: readonly ScriptToken[],
  from: number,
  step: 1 | -1,
  count: number,
): string[] {
  const out: string[] = [];
  for (let i = from; i >= 0 && i < tokens.length && out.length < count; i += step) {
    const t = tokens[i]!;
    if (!t.skip) out.push(t.clean);
  }
  return step === 1 ? out : out.reverse();
}

export function createCommandState(): CommandState {
  return { armed: true, settledAt: 0, settledPhrase: [], settledCommands: 0 };
}

/**
 * Call BEFORE Matcher.feedTranscript. Returns a command to execute, or null. Mutates the state.
 * If the script itself says the phrase near the reading position, it is script text, not a command.
 * `expired`: the last command ran so long ago that the recogniser no longer corrects its words, so a
 * transcript that did not grow can be a new one.
 */
export function detectCommand(
  transcript: string,
  state: CommandState,
  tokens: readonly ScriptToken[],
  currentIndex: number,
  vocabulary: CommandVocabulary = new CommandVocabulary(),
  expired = false,
): CommandResult {
  const words = splitSpoken(transcript, vocabulary.locale);
  if (words.length * 2 < state.settledAt) state.settledAt = 0; // the transcript started over
  const phrase = vocabulary.match(words);
  if (!phrase) {
    state.armed = true;
    return null;
  }
  // A new command adds at least two words, or comes right after the last one. Anything less is the recogniser
  // repeating or correcting itself. Counting alone is not enough: when "twenty four percent" turns into "24%",
  // the transcript gets shorter although a command was added.
  const last = state.settledPhrase;
  const before = words.length - phrase.words.length;
  const commands = vocabulary.countAtEnd(words);
  const follows =
    commands > state.settledCommands &&
    before >= last.length &&
    isAlmost(words.slice(before - last.length, before), last);
  const grown = state.settledAt > 0 && (words.length >= state.settledAt + 2 || follows);
  if (state.settledAt > 0 && !grown && !expired) return null;

  const settle = (armed: boolean): void => {
    state.armed = armed;
    state.settledAt = words.length;
    state.settledPhrase = phrase.words;
    state.settledCommands = commands;
  };
  const nearby = [
    ...wordsAround(tokens, currentIndex - 1, -1, phrase.words.length + CONFLICT_BEFORE),
    ...wordsAround(tokens, currentIndex, 1, CONFLICT_AFTER),
  ];
  if (vocabulary.isSaidIn(nearby, phrase)) {
    settle(true);
    return null;
  }
  if (!state.armed && !grown) return null;
  settle(false);
  return { command: phrase.command };
}

/** Index a command moves to; the caller passes it to Matcher.setIndex. */
export function commandTargetIndex(
  command: CommandName,
  tokens: readonly ScriptToken[],
  currentIndex: number,
): number {
  switch (command) {
    case 'go start':
      return 0;
    case 'go finish':
      return Math.max(0, lastSpeakable(tokens));
    case 'go next':
      return navigateParagraph(tokens, currentIndex, 1);
    case 'go back':
      return navigateParagraph(tokens, currentIndex, -1);
    case 'next sentence':
      return navigateSentence(tokens, currentIndex, 1);
    case 'previous sentence':
      return navigateSentence(tokens, currentIndex, -1);
    case 'mirror':
    case 'follow mouse':
      return currentIndex;
  }
}
