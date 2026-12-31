// Tokenizer from docs/ENGINE_SPEC.md §3.2.
import { cleanWord, isSentenceEnd, segmentIfNeeded } from './text.js';
import type { ScriptToken, TokenizeOptions } from './types.js';

/**
 * For every "[" in the text: does its note end with a "]"? One that is missing its "]" only covers the
 * rest of its line, so a typo cannot silence the whole script.
 */
function closedBrackets(text: string): boolean[] {
  const closed: boolean[] = [];
  for (const { index } of text.matchAll(/\[/g)) {
    const end = text.indexOf(']', index + 1);
    const next = text.indexOf('[', index + 1);
    closed.push(end !== -1 && (next === -1 || end < next));
  }
  return closed;
}

export function tokenize(input: string, options: TokenizeOptions): ScriptToken[] {
  const text = input.replace(/\r\n?/g, '\n').trim();
  if (text === '') return [];
  const tokens: ScriptToken[] = [];
  const closed = closedBrackets(text);
  let brackets = 0;
  let inBracket = false;

  const push = (t: Omit<ScriptToken, 'index'>): void => {
    tokens.push({ ...t, index: tokens.length });
  };
  const pushBreak = (): void =>
    push({ raw: '', clean: '', kind: 'break', skip: true, isNote: false, isSentenceEnd: false });
  const pushStop = (): void =>
    push({ raw: '🛑', clean: '', kind: 'stop', skip: true, isNote: false, isSentenceEnd: false });

  // preserveFormatting = true : every '\n' becomes a break token.
  // preserveFormatting = false: every run of one or more '\n' becomes ONE stop token.
  const chunks = options.preserveFormatting ? text.split('\n') : text.split(/\n+/);
  for (let ci = 0; ci < chunks.length; ci++) {
    if (ci > 0) {
      if (options.preserveFormatting) pushBreak();
      else pushStop();
    }
    const chunk = chunks[ci] ?? '';
    const pieces = segmentIfNeeded(chunk, options.locale)
      .split(/\s+/u)
      .filter((p) => p !== '');
    for (const piece of pieces) {
      const opens = piece.split('[').length - 1;
      brackets += opens;
      if (opens > 0) inBracket = true;
      const isNote = inBracket; // inclusive of the opening and closing pieces
      if (piece.includes(']')) inBracket = false;
      const clean = cleanWord(piece);
      const skip = isNote || clean === '';
      push({ raw: piece, clean, kind: 'word', skip, isNote, isSentenceEnd: isSentenceEnd(piece) });
    }
    if (inBracket && !closed[brackets - 1]) inBracket = false;
  }
  return tokens;
}
