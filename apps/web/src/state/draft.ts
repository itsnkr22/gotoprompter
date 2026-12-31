// The text in the editor survives a reload, a crash and a closed tab (spec §2.6).
import { useRuntimeStore } from './runtime';
import { safeLocalStorage } from './storage';

const KEY = 'vp.draft.v1';
/** While typing, the text is written at most this often. */
export const DRAFT_SAVE_MS = 500;

/** Each tab reloads with its own text; a new tab starts with the one written last. */
export function readDraft(): string | null {
  try {
    const own = sessionStorage.getItem(KEY);
    if (own !== null) return own;
  } catch {
    /* blocked: the shared copy may still work */
  }
  return safeLocalStorage.getItem(KEY) as string | null;
}

function writeDraft(text: string): void {
  try {
    sessionStorage.setItem(KEY, text);
  } catch {
    /* full or blocked */
  }
  void safeLocalStorage.setItem(KEY, text);
}

/** Saves the editor's text whenever it changes. Returns a function that ends this. */
export function installDraftAutosave(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let savedAt = -Infinity;
  let saved = useRuntimeStore.getState().scriptText;

  const save = (): void => {
    if (timer) clearTimeout(timer);
    timer = null;
    const text = useRuntimeStore.getState().scriptText;
    if (text === saved) return;
    saved = text;
    savedAt = performance.now();
    writeDraft(text);
  };
  const unsubscribe = useRuntimeStore.subscribe((state, before) => {
    if (state.scriptText === before.scriptText) return;
    const wait = savedAt + DRAFT_SAVE_MS - performance.now();
    if (wait <= 0) save();
    else timer ??= setTimeout(save, wait);
  });
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', save);
  return () => {
    if (timer) clearTimeout(timer);
    unsubscribe();
    window.removeEventListener('pagehide', save);
    document.removeEventListener('visibilitychange', save);
  };
}
