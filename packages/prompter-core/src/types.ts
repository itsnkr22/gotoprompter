// Data model and option types from docs/ENGINE_SPEC.md §1–§2, §4–§8.

export type TokenKind = 'word' | 'break' | 'stop';

export interface ScriptToken {
  /** Position in the token array. */
  index: number;
  /** Displayed text ('' for break, '🛑' for stop). */
  raw: string;
  /** Matching key: lowercase letters, their marks, and digits; '' when nothing remains. */
  clean: string;
  kind: TokenKind;
  /** Notes, breaks and pure symbols: never matched by voice, cost no autoscroll time, never highlighted. */
  skip: boolean;
  /** Inside [square brackets]. */
  isNote: boolean;
  /** Raw ends a sentence (. ! ? 。 ！ ？ ؟ with optional closing quotes/brackets). */
  isSentenceEnd: boolean;
}

export interface TokenizeOptions {
  /** true: every '\n' becomes a break token; false: every run of '\n' becomes one stop token. */
  preserveFormatting: boolean;
  /** BCP-47 locale; enables word segmentation for scripts without spaces (CJK, Thai). */
  locale?: string;
}

export interface MatcherOptions {
  /** 1..10 — how many script words may be skipped at once around the reading position. */
  lookaheadWords: number;
  locale?: string;
  /** Common words: half the evidence of others, and never the reason for a whole-script jump. */
  stopwords?: ReadonlySet<string>;
  /** false: only follow the words around the reading position, never jump elsewhere. Default true. */
  wholeScript?: boolean;
}

export type MatchResult =
  | { type: 'near'; index: number }
  | { type: 'jump'; index: number; from: number }
  | { type: 'none' }
  | { type: 'finished' };

/** 'go next' and 'go back' move by paragraph. The last two are for the host; they move nothing. */
export type CommandName =
  | 'go start'
  | 'go finish'
  | 'go next'
  | 'go back'
  | 'next sentence'
  | 'previous sentence'
  | 'mirror'
  | 'follow mouse';
export type CommandResult = { command: CommandName } | null;

/** What can be said for each command. A command that is missing or has no phrases cannot be spoken. */
export type CommandPhrases = Readonly<Partial<Record<CommandName, readonly string[]>>>;

export interface CommandState {
  /** False after a command fired, until an update does not end in one. */
  armed: boolean;
  /**
   * Words in the transcript when command words were last dealt with: they ran, or the script says them.
   * The recogniser repeating or correcting those words is not a new command.
   */
  settledAt: number;
  /** The command words themselves, and how many commands in a row the transcript ended with. */
  settledPhrase: readonly string[];
  settledCommands: number;
}

export type AutoScrollMode = 'sound' | 'constant';

export interface AutoScrollerOptions {
  mode: AutoScrollMode;
  /** Words per second, 1.0..6.0. */
  scrollSpeed: number;
  /** Sound mode: how long after the last detected sound scrolling keeps going. Default 250. */
  soundHoldMs?: number;
}

export interface LanguageEntry {
  /** BCP-47 recognition locale, e.g. 'en-US'. */
  id: string;
  /** English display name. */
  name: string;
  group: 'auto' | 'manual';
  /** ISO 639-1 code. */
  iso: string;
  rtl?: true;
}
