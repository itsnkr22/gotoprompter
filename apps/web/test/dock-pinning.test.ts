import { describe, expect, it, vi } from 'vitest';
import {
  DOCK_BOTTOM_MARGIN,
  computeDockTop,
  pinDockToVisualViewport,
  updateDockPosition,
} from '../src/prompter/dock-pinning';

describe('dock pinning', () => {
  it('computes top from the visual viewport', () => {
    expect(computeDockTop({ offsetTop: 10, height: 600 }, 64)).toBe(
      10 + 600 - 64 - DOCK_BOTTOM_MARGIN,
    );
  });

  it('clears positioning when rotated and skips hidden docks', () => {
    const dock = document.createElement('div');
    dock.style.top = '5px';
    document.body.classList.add('vp-rotated');
    updateDockPosition(dock);
    expect(dock.style.top).toBe('');
    document.body.classList.remove('vp-rotated');
    updateDockPosition(dock); // offsetHeight 0 in jsdom → untouched
    expect(dock.style.top).toBe('');
  });

  it('goes back to the bottom when Rotate Screen is switched on, and up again when it is off', () => {
    vi.stubGlobal(
      'visualViewport',
      Object.assign(new EventTarget(), { offsetTop: 0, height: 600 }),
    );
    const dock = document.createElement('div');
    Object.defineProperty(dock, 'offsetHeight', { value: 64 });
    const unpin = pinDockToVisualViewport(dock, document.createElement('div'));
    const relayout = (rotated: boolean): string => {
      document.body.classList.toggle('vp-rotated', rotated);
      dock.dispatchEvent(new Event('vp-relayout'));
      return dock.style.top;
    };
    expect(relayout(false)).toBe('504px');
    expect(relayout(true)).toBe('');
    expect(relayout(false)).toBe('504px');
    unpin();
    vi.unstubAllGlobals();
  });
});
