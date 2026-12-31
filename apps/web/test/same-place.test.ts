import { tokenize } from '@gotoprompter/prompter-core';
import { describe, expect, it } from 'vitest';
import { samePlace } from '../src/script/same-place';

const cut = (text: string, preserveFormatting = true, locale = 'en-US') =>
  tokenize(text, { preserveFormatting, locale });

describe('samePlace', () => {
  const text = 'One two.\n\n\nThree [smile] four five.\n\nSix seven eight.';
  const at = (tokens: ReturnType<typeof cut>, raw: string): number =>
    tokens.findIndex((t) => t.raw === raw);

  it('finds the same word when only the formatting changes', () => {
    const a = cut(text, true);
    const b = cut(text, false);
    for (const word of ['One', 'Three', 'four', 'eight.']) {
      expect(samePlace(a, b, at(a, word))).toBe(at(b, word));
      expect(samePlace(b, a, at(b, word))).toBe(at(a, word));
    }
  });

  it('finds the same word when the text before or after it was edited', () => {
    const a = cut(text);
    const more = cut(`A new opening with several words. ${text} And an ending.`);
    expect(samePlace(a, more, at(a, 'four'))).toBe(at(more, 'four'));
    expect(samePlace(more, a, at(more, 'Six'))).toBe(at(a, 'Six'));
  });

  it('stays close when the words are cut differently', () => {
    const story = '今日は晴れです。明日も晴れるでしょう。散歩に行きましょう。';
    const a = cut(story, true, 'ja-JP');
    const b = tokenize([...story].join(' '), { preserveFormatting: true, locale: 'en-US' });
    const half = samePlace(a, b, Math.floor(a.length / 2)) / b.length;
    expect(half).toBeGreaterThan(0.35);
    expect(half).toBeLessThan(0.65);
  });

  it('copes with the end and with empty scripts', () => {
    const a = cut(text);
    expect(samePlace(a, a, a.length)).toBe(at(a, 'eight.'));
    expect(samePlace([], a, 3)).toBe(0);
    expect(samePlace(a, [], 3)).toBe(0);
  });
});
