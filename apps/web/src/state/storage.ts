// localStorage wrapper that keeps working when the browser refuses to save: private windows, blocked
// site data, full storage (spec §2.5). What could not be stored lives in memory until the tab closes.
import type { StateStorage } from 'zustand/middleware';

export type StorageFailure = 'full' | 'blocked';

const memory = new Map<string, string>();
const failures = new Map<string, StorageFailure>();
const listeners = new Set<(failure: StorageFailure) => void>();

function reasonOf(error: unknown): StorageFailure {
  const name = error instanceof DOMException ? error.name : '';
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED'
    ? 'full'
    : 'blocked';
}

export const safeLocalStorage: StateStorage = {
  getItem: (name) => {
    const unsaved = memory.get(name);
    if (unsaved !== undefined) return unsaved;
    try {
      return localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    try {
      localStorage.setItem(name, value);
      memory.delete(name);
      failures.delete(name);
    } catch (error) {
      const reason = reasonOf(error);
      memory.set(name, value);
      failures.set(name, reason);
      for (const cb of listeners) cb(reason);
    }
  },
  removeItem: (name) => {
    memory.delete(name);
    failures.delete(name);
    try {
      localStorage.removeItem(name);
    } catch {
      /* nothing was stored */
    }
  },
};

/** Why the newest value of this key could not be stored, or null when it was. */
export function storageFailure(name: string): StorageFailure | null {
  return failures.get(name) ?? null;
}

export function onStorageFailure(cb: (failure: StorageFailure) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Test helper: forget what is only in memory. */
export function __resetStorageForTests(): void {
  memory.clear();
  failures.clear();
  listeners.clear();
}
