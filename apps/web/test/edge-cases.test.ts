import { tokenize } from '@gotoprompter/prompter-core';
import { describe, expect, it, vi } from 'vitest';
import { PrompterController } from '../src/prompter/prompter-controller';
import { DEFAULT_SETTINGS } from '../src/state/settings';
import {
  __resetStorageForTests,
  onStorageFailure,
  safeLocalStorage,
  storageFailure,
} from '../src/state/storage';

function mount(script: string) {
  const container = document.createElement('div');
  const scrollEl = document.createElement('div');
  scrollEl.appendChild(container);
  document.body.appendChild(scrollEl);
  const c = new PrompterController({
    container,
    scrollEl,
    getSettings: () => DEFAULT_SETTINGS,
    onIndexChange: vi.fn(),
  });
  c.load(tokenize(script, { preserveFormatting: true }));
  return { c, container };
}

describe('edge cases', () => {
  it('a script of only notes renders, is finished, and never throws', () => {
    const { c, container } = mount('[note only] [another]');
    expect(container.querySelectorAll('.vp-note')).toHaveLength(3);
    expect(c.finished).toBe(true);
    expect(c.feedTranscript('note only')).toEqual({ type: 'finished' });
    expect(() => c.scrollToCurrent()).not.toThrow();
    expect(() => c.restart()).not.toThrow();
  });

  it('20,000 words load and scroll in time proportional to their number', () => {
    const measure = (count: number): number => {
      const words = Array.from({ length: count }, (_, i) => `w${i}`).join(' ');
      const t0 = performance.now();
      const { c, container } = mount(words);
      expect(container.children).toHaveLength(count);
      c.setIndex(count - 1);
      expect(container.querySelector(`#w-${count - 1}`)).toHaveClass('vp-word-current');
      expect(container.querySelector('#w-0')).toHaveClass('vp-word-past');
      return performance.now() - t0;
    };
    // Compared with a small script on the same machine, so other programs do not matter much.
    const small = Math.min(measure(1000), measure(1000), measure(1000));
    expect(measure(20_000) / small).toBeLessThan(200); // 20 times the words; 400 would be quadratic
  }, 60_000);

  it('a 200-character word still matches on its clean form', () => {
    const long = 'x'.repeat(200);
    const { c } = mount(`start ${long} end`);
    c.feedTranscript('start');
    expect(c.feedTranscript(long)).toEqual({ type: 'near', index: 2 });
  });

  it('what cannot be stored stays in memory, and saving resumes when it is possible again', () => {
    __resetStorageForTests();
    const told = vi.fn();
    onStorageFailure(told);
    const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    safeLocalStorage.setItem('k', 'v');
    expect(safeLocalStorage.getItem('k')).toBe('v');
    expect(storageFailure('k')).toBe('full');
    expect(told).toHaveBeenCalledExactlyOnceWith('full');
    refuse.mockRestore();
    safeLocalStorage.setItem('k', 'v2');
    expect(localStorage.getItem('k')).toBe('v2');
    expect(storageFailure('k')).toBeNull();
    __resetStorageForTests();
  });
});
