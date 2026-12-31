import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HISTORY_KEY,
  HISTORY_MAX,
  isSmallEdit,
  makePreview,
  useHistoryStore,
} from '../src/state/history';
import { __resetStorageForTests } from '../src/state/storage';

const texts = (): string[] => useHistoryStore.getState().items.map((i) => i.text);
const stored = (): string[] =>
  (
    JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '{}') as {
      state?: { items?: { text: string }[] };
    }
  ).state?.items?.map((i) => i.text) ?? [];

describe('history', () => {
  beforeEach(() => {
    localStorage.clear();
    __resetStorageForTests();
    useHistoryStore.setState({ items: [] });
  });
  afterEach(() => vi.restoreAllMocks());

  it('saves newest first and caps the list', () => {
    const h = useHistoryStore.getState();
    for (let i = 0; i < HISTORY_MAX + 2; i++) h.save(`script ${i}`);
    expect(texts()).toHaveLength(HISTORY_MAX);
    expect(texts()[0]).toBe(`script ${HISTORY_MAX + 1}`);
  });

  it('opening saved scripts moves them to the top and never pushes others out', () => {
    const h = useHistoryStore.getState();
    for (let i = 0; i < HISTORY_MAX; i++) h.save(`script ${i}`);
    for (let n = 0; n < 20; n++) h.save(n % 2 ? 'script 3' : 'script 4');
    expect(new Set(texts()).size).toBe(HISTORY_MAX);
    expect(texts().slice(0, 2)).toEqual(['script 3', 'script 4']);
  });

  it('a script with a few words changed takes the place of the old version', () => {
    const h = useHistoryStore.getState();
    const script = 'Good morning and welcome to our weekly update about the new office in town.';
    h.save('another script');
    h.save(script);
    h.save(script.replace('town', 'Paris'));
    expect(texts()).toEqual([script.replace('town', 'Paris'), 'another script']);
    h.save('Good evening and welcome to a very different talk about bread, butter and jam.');
    expect(texts()).toHaveLength(3);
  });

  it('tells small edits from other scripts', () => {
    const words = Array.from({ length: 60 }, (_, i) => `word${i}`);
    const base = words.join(' ');
    const with_ = (...changes: [number, string][]): string => {
      const w = [...words];
      for (const [i, x] of changes) w[i] = x;
      return w.join(' ');
    };
    expect(isSmallEdit(base, with_([10, 'x'], [40, 'y']))).toBe(true);
    expect(isSmallEdit(base, `${base} and one more thing`)).toBe(true);
    expect(isSmallEdit(base, with_([5, 'a'], [15, 'b'], [25, 'c'], [35, 'd'], [45, 'e']))).toBe(
      false,
    );
    expect(isSmallEdit(base, `${base} ${base}`)).toBe(false);
    expect(isSmallEdit('Take one', 'Take two')).toBe(false);
  });

  it('keeps what another tab saved in the meantime', async () => {
    vi.resetModules();
    const a = (await import('../src/state/history')).useHistoryStore;
    vi.resetModules();
    const b = (await import('../src/state/history')).useHistoryStore;
    a.getState().save('written in tab A');
    b.getState().save('written in tab B');
    a.getState().save('and again in tab A');
    expect(stored()).toEqual(['and again in tab A', 'written in tab B', 'written in tab A']);
  });

  it('makes room when storage is full, and keeps everything in this tab when that does not help', () => {
    const h = useHistoryStore.getState();
    for (let i = 0; i < 5; i++) h.save(`old script ${i} ${'x'.repeat(10_000)}`);
    const real = Storage.prototype.setItem;
    let limit = 45_000;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k, v) {
      if (v.length > limit) throw new DOMException('full', 'QuotaExceededError');
      real.call(this, k, v);
    });
    h.save('the script in use');
    expect(stored()[0]).toBe('the script in use');
    expect(stored().length).toBeGreaterThan(2);
    expect(texts()).toEqual(stored());
    limit = 10;
    h.save('one more');
    expect(texts()[0]).toBe('one more');
    expect(texts().length).toBeGreaterThan(3);
  });

  it('rescues scripts from stored data that was cut off', async () => {
    localStorage.setItem(
      HISTORY_KEY,
      '{"state":{"items":[{"id":1,"text":"My \\"important\\" script","preview":"My","date":"2026-0',
    );
    vi.resetModules();
    const { useHistoryStore: h } = await import('../src/state/history');
    expect(h.getState().items.map((i) => i.text)).toEqual(['My "important" script']);
  });

  it('seeds the demo only when empty and tags it', () => {
    useHistoryStore.getState().seedDemo('demo text');
    expect(useHistoryStore.getState().items[0]!.tag).toBe('demo');
    useHistoryStore.getState().seedDemo('again');
    expect(useHistoryStore.getState().items).toHaveLength(1);
  });

  it('builds previews and ISO dates, keeps the doc url', () => {
    expect(makePreview('a'.repeat(50))).toBe(`${'a'.repeat(40)}…`);
    expect(makePreview('short  text\nhere')).toBe('short text here');
    useHistoryStore.getState().save('x', 'https://docs.google.com/document/d/abc');
    const item = useHistoryStore.getState().items[0]!;
    expect(item.googleDocUrl).toContain('docs.google.com');
    expect(() => new Date(item.date).toISOString()).not.toThrow();
  });
});
