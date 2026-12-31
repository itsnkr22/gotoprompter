// Prompter keyboard shortcuts (spec §6.6).
import { useEffect } from 'react';
import { resetApp, restartScript } from '../script/load-script';
import { services } from '../services';
import { closeAllDropdowns, dropdownOpen } from '../setup/LanguageDropdown';
import { useRuntimeStore } from '../state/runtime';
import { handleMicClick } from './mic-state';

/** Where text is typed. Switches, sliders and colour fields are inputs too, but take no letters. */
const EDITABLE =
  'input:not([type="checkbox"], [type="range"], [type="color"]), textarea, [contenteditable]';
/** Controls that Space and Enter operate themselves. */
const CONTROL = 'button, a[href], [role="option"]';

const within = (target: EventTarget | null, selector: string): boolean =>
  !!(target as HTMLElement | null)?.closest?.(selector);

export function isEditableTarget(target: EventTarget | null): boolean {
  return within(target, EDITABLE);
}

/** Returns true when the key was handled. Exported for unit tests. */
export function handlePrompterKey(event: KeyboardEvent): boolean {
  const runtime = useRuntimeStore.getState();
  if (runtime.phase !== 'prompter' || runtime.openModal) return false;
  if (isEditableTarget(event.target)) return false;
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  const c = services.controller;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (key === ' ' && within(event.target, CONTROL)) return false;
  // Letters look for an entry in a list.
  if (within(event.target, 'select') && key !== 'Escape') return false;
  // Inside the settings, the other keys belong to the controls there.
  if (within(event.target, '#settingsPanel') && key !== 'Escape' && key !== 's') return false;
  if (event.repeat && !key.startsWith('Arrow')) {
    // A key that is held down acts once; a held Space must not scroll the page either.
    if (key === ' ') event.preventDefault();
    return true;
  }
  switch (key) {
    case ' ':
      event.preventDefault();
      void handleMicClick();
      return true;
    case 'r':
      restartScript();
      return true;
    case 'Escape':
      if (dropdownOpen()) closeAllDropdowns();
      else if (runtime.settingsOpen) runtime.toggleSettings(false);
      else resetApp();
      return true;
    case 's':
      runtime.toggleSettings();
      return true;
    case 'ArrowLeft':
      event.preventDefault();
      c?.navigateParagraph(-1);
      return true;
    case 'ArrowRight':
      event.preventDefault();
      c?.navigateParagraph(1);
      return true;
    case 'ArrowUp':
      event.preventDefault();
      c?.step(-1);
      return true;
    case 'ArrowDown':
      event.preventDefault();
      c?.step(1);
      return true;
    default:
      return false;
  }
}

export function usePrompterShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      handlePrompterKey(e);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
