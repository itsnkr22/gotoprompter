// Recent scripts (spec §2.2, Registry B).
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { StateStorage } from 'zustand/middleware';
import { safeLocalStorage, storageFailure } from './storage';

export interface HistoryItem {
  id: number;
  text: string;
  preview: string;
  date: string;
  tag?: 'demo';
  googleDocUrl?: string;
}

export const HISTORY_KEY = 'vp.history.v1';
export const HISTORY_MAX = 50;
export const PREVIEW_CHARS = 40;

export function makePreview(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > PREVIEW_CHARS ? `${flat.slice(0, PREVIEW_CHARS)}…` : flat;
}

/** A few words changed: at most one in ten. */
export function isSmallEdit(before: string, after: string): boolean {
  const a = before.split(/\s+/);
  const b = after.split(/\s+/);
  const longer = Math.max(a.length, b.length);
  const allowed = Math.floor(longer / 10);
  if (allowed === 0) return false;

  // One place changed: everything before and after it is the same.
  const shorter = Math.min(a.length, b.length);
  let start = 0;
  while (start < shorter && a[start] === b[start]) start++;
  let end = 0;
  while (end < shorter - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  if (longer - start - end <= allowed) return true;

  // Several places changed: count the runs of three words that are new.
  const runs = (words: string[]): string[] =>
    words.slice(2).map((word, i) => `${words[i]} ${words[i + 1]} ${word}`);
  const known = new Set(runs(a));
  const added = runs(b).filter((run) => !known.has(run)).length;
  return Math.max(added, longer - shorter) <= allowed;
}

/** Rescues the texts from stored data that no longer parses, instead of starting empty. */
function repaired(raw: string): string {
  try {
    JSON.parse(raw);
    return raw;
  } catch {
    const items: HistoryItem[] = [];
    for (const [, quoted] of raw.matchAll(/"text":("(?:[^"\\]|\\.)*")/g)) {
      try {
        const text = JSON.parse(quoted!) as string;
        items.push({
          id: items.length + 1,
          text,
          preview: makePreview(text),
          date: new Date().toISOString(),
        });
      } catch {
        /* this one is beyond repair */
      }
    }
    return JSON.stringify({ state: { items }, version: 1 });
  }
}

const historyStorage: StateStorage = {
  ...safeLocalStorage,
  getItem: (name) => {
    const raw = safeLocalStorage.getItem(name) as string | null;
    return raw === null ? null : repaired(raw);
  },
};

export interface HistoryStore {
  items: HistoryItem[];
  save(text: string, googleDocUrl?: string | null): void;
  seedDemo(text: string): void;
  clear(): void;
}

export const useHistoryStore = create<HistoryStore>()(
  persist(
    (set, get) => {
      /** Scripts that another tab saved in the meantime must not be overwritten. */
      const refresh = (): void => void useHistoryStore.persist.rehydrate();

      const write = (items: HistoryItem[]): void => {
        set({ items });
        // Storage is full: the oldest scripts make room for the one in use.
        for (let n = items.length - 1; n > 0 && storageFailure(HISTORY_KEY) === 'full'; n--) {
          set({ items: items.slice(0, n) });
        }
        if (storageFailure(HISTORY_KEY)) set({ items }); // did not help: keep them all in this tab
      };

      return {
        items: [],
        save: (text, googleDocUrl) => {
          refresh();
          const items = get().items;
          const same = items.find((i) => i.text === text);
          // The script used last, with a few words changed: the new version takes its place.
          const newest = items[0];
          const old = same ?? (newest && isSmallEdit(newest.text, text) ? newest : undefined);
          const url = googleDocUrl ?? same?.googleDocUrl;
          const item: HistoryItem = {
            id: old?.id ?? Math.max(Date.now(), ...items.map((i) => i.id + 1)),
            text,
            preview: makePreview(text),
            date: new Date().toISOString(),
            ...(same?.tag ? { tag: same.tag } : {}),
            ...(url ? { googleDocUrl: url } : {}),
          };
          write([item, ...items.filter((i) => i !== old)].slice(0, HISTORY_MAX));
        },
        seedDemo: (text) => {
          if (get().items.length > 0) return;
          write([
            {
              id: Date.now(),
              text,
              preview: makePreview(text),
              date: new Date().toISOString(),
              tag: 'demo',
            },
          ]);
        },
        clear: () => set({ items: [] }),
      };
    },
    {
      name: HISTORY_KEY,
      version: 1,
      storage: createJSONStorage(() => historyStorage),
      partialize: (s) => ({ items: s.items }),
      merge: (persisted, current) => {
        const p = persisted as { items?: unknown } | undefined;
        const items = Array.isArray(p?.items)
          ? (p.items as HistoryItem[])
              .filter((i) => i && typeof i.text === 'string')
              .slice(0, HISTORY_MAX)
          : [];
        return { ...current, items };
      },
    },
  ),
);
