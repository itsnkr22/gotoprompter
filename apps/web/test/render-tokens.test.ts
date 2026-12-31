import { tokenize } from '@gotoprompter/prompter-core';
import { describe, expect, it, vi } from 'vitest';
import { installTapDelegation, renderTokens } from '../src/prompter/render-tokens';

const shown = (text: string, locale?: string): string => {
  const el = document.createElement('div');
  renderTokens(el, tokenize(text, { preserveFormatting: true, ...(locale ? { locale } : {}) }));
  return el.textContent;
};

describe('renderTokens', () => {
  it('writes the words as text with spaces between them', () => {
    expect(shown('Hello there, [smile] world.')).toBe('Hello there, [smile] world.');
    // Hebrew with an English name: one run of text, so the browser orders "New York" correctly.
    expect(shown('ברוכים הבאים ל New York', 'he-IL')).toBe('ברוכים הבאים ל New York');
    expect(shown('안녕하세요 여러분', 'ko-KR')).toBe('안녕하세요 여러분');
  });

  it('adds no spaces where the script has none', () => {
    expect(shown('今日は晴れです。明日も晴れ。', 'ja-JP')).toBe('今日は晴れです。明日も晴れ。');
    expect(shown('ขอบคุณที่มาวันนี้', 'th-TH')).toBe('ขอบคุณที่มาวันนี้');
  });

  it('ignores the second half of a double click', () => {
    const el = document.createElement('div');
    const tokens = tokenize('one two', { preserveFormatting: true });
    renderTokens(el, tokens);
    const onTap = vi.fn();
    installTapDelegation(el, () => tokens, onTap);
    const click = (detail: number): boolean =>
      el.querySelector('#w-1')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
    click(2);
    expect(onTap).not.toHaveBeenCalled();
    click(1);
    expect(onTap).toHaveBeenCalledExactlyOnceWith(1);
  });
});
