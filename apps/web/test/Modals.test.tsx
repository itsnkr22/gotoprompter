import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Modals } from '../src/modals/Modals';
import { useFlagsStore } from '../src/state/flags';
import { useRuntimeStore } from '../src/state/runtime';

vi.mock('../src/env', () => ({ env: { API_BASE: 'http://api.test' } }));

const DOC = `https://docs.google.com/document/d/${'z'.repeat(44)}/edit`;

describe('Modals', () => {
  beforeEach(() => {
    localStorage.clear();
    useRuntimeStore.getState().reset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('a cancelled Google Docs import does not replace what is typed afterwards', async () => {
    let answer!: (r: Response) => void;
    vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => (answer = resolve)));
    useRuntimeStore.getState().openModalId('googleDocImport');
    render(<Modals />);
    fireEvent.change(document.getElementById('googleDocUrlInput')!, { target: { value: DOC } });
    fireEvent.click(document.getElementById('confirmGoogleDocImportBtn')!);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(useRuntimeStore.getState().openModal).toBeNull();
    act(() => useRuntimeStore.getState().setScriptText('something new'));
    await act(async () => {
      answer(new Response('Text of the document.'));
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(useRuntimeStore.getState().scriptText).toBe('something new');
    expect(useRuntimeStore.getState().phase).toBe('setup');
  });

  it('asks before an unsaved recording is thrown away', () => {
    act(() => useRuntimeStore.getState().showToast('recordingReady', 'Ready', Infinity));
    render(<Modals />);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(useRuntimeStore.getState().toasts).toHaveLength(1);
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(useRuntimeStore.getState().toasts).toHaveLength(0);
  });

  it('remembers that the update message was closed', () => {
    act(() => useRuntimeStore.getState().showToast('swUpdate', 'New version', Infinity));
    render(<Modals />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(useFlagsStore.getState().swUpdateDismissedAt).toBeDefined();
  });
});
