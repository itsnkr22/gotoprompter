// Decides when a spoken command runs (docs/ENGINE_SPEC.md §5, host contract). Mirrors
// apps/mac/VoxPrompt/Prompting/VoiceCommandGate.swift.
import {
  CommandVocabulary,
  commandPhrases,
  createCommandState,
  detectCommand,
  splitSpoken,
} from '@gotoprompter/prompter-core';
import type { CommandName, ScriptToken } from '@gotoprompter/prompter-core';

/**
 * A command heard in an unfinished transcript waits this long. In "go back to the drawing board" more
 * words follow, and it was speech. A final result confirms it at once.
 */
export const COMMAND_CONFIRM_MS = 450;
/** After this long the recogniser no longer corrects the words of a command that ran. */
export const COMMAND_CORRECTION_MS = 2000;

/** 'waiting': may be a command; `onConfirmed` follows unless more words arrive. */
export type Heard = 'speech' | 'waiting' | { run: CommandName };

/** The phrases of a script's language. A page has no window that could follow the mouse. */
function vocabularyFor(locale?: string): CommandVocabulary {
  return new CommandVocabulary({ ...commandPhrases(locale), 'follow mouse': [] }, locale);
}

export class VoiceCommandGate {
  private vocabulary = vocabularyFor();
  private state = createCommandState();
  private firedAt: number | null = null;
  private pending: { command: CommandName; timer: ReturnType<typeof setTimeout> } | null = null;

  constructor(private readonly onConfirmed: (command: CommandName) => void) {}

  /** The words heard last may still turn out to be a command. */
  get waiting(): boolean {
    return this.pending !== null;
  }

  /** Commands are said in the language of the script. */
  setLocale(locale: string | undefined): void {
    if (locale !== this.vocabulary.locale) this.vocabulary = vocabularyFor(locale);
  }

  hear(text: string, isFinal: boolean, tokens: readonly ScriptToken[], index: number): Heard {
    const { vocabulary, state } = this;
    const expired =
      this.firedAt !== null && performance.now() - this.firedAt > COMMAND_CORRECTION_MS;
    const found = detectCommand(text, state, tokens, index, vocabulary, expired)?.command;
    if (found) {
      this.cancel();
      if (isFinal) return this.run(found);
      const timer = setTimeout(() => this.onConfirmed(this.run(found).run), COMMAND_CONFIRM_MS);
      this.pending = { command: found, timer };
      return 'waiting';
    }
    if (!this.pending) return 'speech';
    const words = splitSpoken(text, vocabulary.locale);
    if (vocabulary.match(words)?.command === this.pending.command) {
      return isFinal ? this.run(this.pending.command) : 'waiting'; // the same words again
    }
    this.cancel();
    this.state.settledAt = 0; // it never ran
    return 'speech';
  }

  /** Drops a waiting command (listening stopped, script changed, the reader moved by hand). */
  cancel(): void {
    if (this.pending) clearTimeout(this.pending.timer);
    this.pending = null;
  }

  beginUtterance(): void {
    this.cancel();
    this.state = createCommandState();
    this.firedAt = null;
  }

  /** The transcript lost this many words at its start. */
  forget(words: number): void {
    this.state.settledAt = Math.max(0, this.state.settledAt - words);
  }

  private run(command: CommandName): { run: CommandName } {
    this.cancel();
    this.firedAt = performance.now();
    return { run: command };
  }
}
