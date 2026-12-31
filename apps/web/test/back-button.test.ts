import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBackButton } from '../src/prompter/back-button';
import { useRuntimeStore } from '../src/state/runtime';

const phase = (): string => useRuntimeStore.getState().phase;
const go = (to: 'setup' | 'prompter'): void => useRuntimeStore.getState().setPhase(to);

describe("the browser's Back button", () => {
  let uninstall: () => void;
  beforeEach(() => {
    history.pushState(null, ''); // the page the app was opened on
    useRuntimeStore.getState().reset();
    uninstall = installBackButton();
  });
  afterEach(() => {
    uninstall();
    vi.restoreAllMocks();
  });

  /** The reader presses Back in the editor. Resolves when the app goes on to the page before it. */
  const leaves = async (): Promise<void> => {
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    history.go(-1);
    await vi.waitFor(() => expect(back).toHaveBeenCalledTimes(1));
  };

  it('returns from the prompter to the editor', async () => {
    go('prompter');
    history.back();
    await vi.waitFor(() => expect(phase()).toBe('setup'));
    expect(history.state).toBeNull();
  });

  it('adds one entry however often the prompter is opened, and none that has to be left twice', async () => {
    go('prompter');
    const { length } = history;
    for (let i = 0; i < 5; i++) {
      go('setup');
      go('prompter');
    }
    expect(history.length).toBe(length);
    go('setup');
    await leaves();
  });

  it('a script opened right after going back stays open, and Back still works', async () => {
    go('prompter');
    go('setup');
    go('prompter');
    await new Promise((r) => setTimeout(r, 30));
    expect(phase()).toBe('prompter');
    history.back();
    await vi.waitFor(() => expect(phase()).toBe('setup'));
  });

  it('after a reload in the prompter, one press of Back leaves too', async () => {
    go('prompter');
    uninstall();
    useRuntimeStore.getState().reset(); // the app starts in the editor
    uninstall = installBackButton();
    await leaves();
  });
});
