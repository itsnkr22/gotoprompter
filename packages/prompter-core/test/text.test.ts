import { describe, expect, it } from 'vitest';
import {
  cleanWord,
  isSentenceEnd,
  needsSegmentation,
  needsSpaceBetween,
  segmentIfNeeded,
  splitSpoken,
} from '../src/text.js';

describe('text utilities', () => {
  it('cleanWord strips punctuation, lowercases and NFC-normalises', () => {
    expect(cleanWord('Hello,')).toBe('hello');
    expect(cleanWord("don't")).toBe('dont');
    expect(cleanWord('—')).toBe('');
    expect(cleanWord('Ünïcode')).toBe('ünïcode');
    expect(cleanWord('é')).toBe('é');
  });
  it('splitSpoken drops empties', () => {
    expect(splitSpoken('  Hello, —  world! ')).toEqual(['hello', 'world']);
  });
  it('keeps the marks of letters and drops the rest', () => {
    expect(cleanWord('की')).toBe('की');
    expect(cleanWord('ที่นี่')).toBe('ที่นี่');
    expect(cleanWord('مَرحبًا')).toBe('مرحبا'); // vowel signs, which recognisers leave out
    expect(cleanWord('שָׁלוֹם')).toBe('שלום');
    expect(cleanWord('❤️')).toBe('');
    expect(cleanWord('1️⃣')).toBe('1');
  });
  it('sentence end detection', () => {
    expect(isSentenceEnd('end.')).toBe(true);
    expect(isSentenceEnd('end.")')).toBe(true);
    expect(isSentenceEnd('mid')).toBe(false);
    expect(isSentenceEnd('終わり。')).toBe(true);
    expect(isSentenceEnd('نعم؟')).toBe(true);
  });
  it('needsSegmentation follows the locale when known', () => {
    expect(needsSegmentation('hello', 'ja-JP')).toBe(true);
    expect(needsSegmentation('今日は', 'en-US')).toBe(false);
    expect(needsSegmentation('今日は晴れ', undefined)).toBe(true);
    expect(needsSegmentation('mostly latin 日', undefined)).toBe(false);
    expect(needsSegmentation('123', undefined)).toBe(false);
  });
  it('needsSpaceBetween leaves out the spaces that Chinese, Japanese and Thai do not have', () => {
    expect(needsSpaceBetween('hello', 'world')).toBe(true);
    expect(needsSpaceBetween('今日', 'は')).toBe(false);
    expect(needsSpaceBetween('晴れ。', '明日')).toBe(false);
    expect(needsSpaceBetween('プロンプター', 'を')).toBe(false);
    expect(needsSpaceBetween('ขอบคุณ', 'ครับ')).toBe(false);
    expect(needsSpaceBetween('안녕하세요', '여러분')).toBe(true);
    expect(needsSpaceBetween('東京', 'Tokyo')).toBe(true);
  });
  it('segmentIfNeeded keeps punctuation attached', () => {
    const out = segmentIfNeeded('今日は晴れです。', 'ja-JP');
    expect(out.endsWith('。')).toBe(true);
    expect(out.includes(' ')).toBe(true);
    expect(segmentIfNeeded('plain text', 'en-US')).toBe('plain text');
  });
});
