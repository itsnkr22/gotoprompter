import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Boots a fresh copy of the app's state, like a reload does. */
async function reload() {
  vi.resetModules();
  const { boot } = await import('../src/boot');
  boot();
  return (await import('../src/state/runtime')).useRuntimeStore;
}

describe('the text in the editor', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => vi.useRealTimers());

  it('survives a reload without pressing Start', async () => {
    const first = await reload();
    expect(first.getState().scriptText).toContain('Welcome');
    first.getState().setScriptText('Two hours of writing');
    first.getState().setScriptText('Two hours of writing, never started.');
    window.dispatchEvent(new Event('pagehide'));
    const second = await reload();
    expect(second.getState().scriptText).toBe('Two hours of writing, never started.');
  });

  it('is saved while typing, not only when the page closes', async () => {
    const app = await reload();
    app.getState().setScriptText('a');
    for (const text of ['ab', 'abc', 'abcd']) app.getState().setScriptText(text);
    await vi.advanceTimersByTimeAsync(600);
    expect(localStorage.getItem('vp.draft.v1')).toBe('abcd');
  });

  it('a new tab starts with the newest text, a reloaded tab with its own', async () => {
    localStorage.setItem('vp.draft.v1', 'written in the other tab');
    expect((await reload()).getState().scriptText).toBe('written in the other tab');
    sessionStorage.setItem('vp.draft.v1', 'written in this tab');
    expect((await reload()).getState().scriptText).toBe('written in this tab');
  });

  it('an emptied editor shows the last script again after a reload', async () => {
    const app = await reload();
    app.getState().setScriptText('');
    window.dispatchEvent(new Event('pagehide'));
    expect((await reload()).getState().scriptText).toContain('Welcome');
  });
});
