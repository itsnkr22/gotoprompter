// The browser's Back button, and the back gesture on phones, return to the editor instead of leaving
// the app in the middle of a script (spec §5.3).
import { resetApp } from '../script/load-script';
import { useRuntimeStore } from '../state/runtime';

/**
 * The prompter gets one entry of its own in the tab's history. When the reader leaves it with the
 * button in the app, the entry stays as a spare: going back by script would race with the next start.
 */
type Entry = 'prompter' | 'spare';

const entryOf = (state: unknown): Entry | null =>
  (state as { vpEntry?: Entry } | null)?.vpEntry ?? null;
const mark = (vpEntry: Entry): void => history.replaceState({ vpEntry }, '');

/** Returns a function that ends this. */
export function installBackButton(): () => void {
  // After a reload in the prompter the app starts in the editor.
  if (entryOf(history.state)) mark('spare');

  const unsubscribe = useRuntimeStore.subscribe((state, before) => {
    if (state.phase === before.phase) return;
    const entry = entryOf(history.state);
    if (state.phase === 'prompter') {
      if (entry) mark('prompter');
      else history.pushState({ vpEntry: 'prompter' satisfies Entry }, '');
    } else if (entry) {
      mark('spare');
    }
  });
  const onPopState = (e: PopStateEvent): void => {
    if (useRuntimeStore.getState().phase === 'prompter') {
      if (!entryOf(e.state)) resetApp();
    } else if (entryOf(e.state)) {
      mark('spare'); // Forward, after Back
    } else {
      history.back(); // from the spare entry: the reader wants to leave
    }
  };
  window.addEventListener('popstate', onPopState);
  return () => {
    unsubscribe();
    window.removeEventListener('popstate', onPopState);
  };
}
