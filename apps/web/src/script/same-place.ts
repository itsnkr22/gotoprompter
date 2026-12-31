// Keeps the reading position when a script is cut into words again: other formatting or language, or
// a new version of the text.
import type { ScriptToken } from '@gotoprompter/prompter-core';

/** Words on either side by which a place is recognised in a text that changed around it. */
const CONTEXT = 6;

/** The index in `next` of the word that stands where `index` stood in `old`. */
export function samePlace(
  old: readonly ScriptToken[],
  next: readonly ScriptToken[],
  index: number,
): number {
  const a = old.filter((t) => !t.skip);
  const b = next.filter((t) => !t.skip);
  if (a.length === 0 || b.length === 0) return 0;
  const found = a.findIndex((t) => t.index >= index);
  const at = found === -1 ? a.length - 1 : found;

  const shorter = Math.min(a.length, b.length);
  let start = 0; // words at the beginning that did not change
  while (start < shorter && a[start]!.clean === b[start]!.clean) start++;
  let end = 0; // and at the end
  while (end < shorter - start && a[a.length - 1 - end]!.clean === b[b.length - 1 - end]!.clean)
    end++;

  let place: number;
  if (at < start) place = at;
  else if (at >= a.length - end) place = at + b.length - a.length;
  else {
    const share = (at - start) / (a.length - end - start);
    place = start + Math.floor(share * (b.length - end - start));
    // The same word among the same neighbours, if there is one; the nearest to the estimate wins.
    const estimate = place;
    let best = 3;
    for (let j = start; j < b.length - end; j++) {
      if (b[j]!.clean !== a[at]!.clean) continue;
      let same = 0;
      for (let d = -CONTEXT; d <= CONTEXT; d++) {
        const word = a[at + d]?.clean;
        if (word !== undefined && word === b[j + d]?.clean) same++;
      }
      const nearer = Math.abs(j - estimate) < Math.abs(place - estimate);
      if (same > best || (same === best && (nearer || place === estimate))) {
        best = same;
        place = j;
      }
    }
  }
  return b[Math.min(b.length - 1, place)]!.index;
}
