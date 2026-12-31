import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Modals } from '../src/modals/Modals';
import { SetupScreen } from '../src/setup/SetupScreen';
import { useHistoryStore } from '../src/state/history';
import { useRuntimeStore } from '../src/state/runtime';
import { DEFAULT_SETTINGS, useSettingsStore } from '../src/state/settings';

describe('SetupScreen', () => {
  beforeEach(() => {
    localStorage.clear();
    useRuntimeStore.getState().reset();
    useHistoryStore.setState({ items: [] });
    useSettingsStore.setState({ ...DEFAULT_SETTINGS });
  });

  it('disables Start when the script is empty and enables it with text', () => {
    render(<SetupScreen />);
    const start = screen.getByTestId('start-button');
    expect(start).toBeDisabled();
    fireEvent.change(screen.getByTestId('script-input'), { target: { value: 'hello there' } });
    expect(start).toBeEnabled();
    fireEvent.click(start);
    expect(useRuntimeStore.getState().phase).toBe('prompter');
  });

  it('shows the language dropdown states', () => {
    render(<SetupScreen />);
    expect(screen.getByTestId('setup-language-title')).toHaveTextContent('Auto-detect');
    act(() => useRuntimeStore.getState().setLanguages({ detected: 'fr-FR', selected: 'fr-FR' }));
    expect(screen.getByTestId('setup-language-title')).toHaveTextContent('Automatic (French)');
    act(() => useSettingsStore.getState().set('languageSetting', 'de-DE'));
    expect(screen.getByTestId('setup-language-title')).toHaveTextContent('German');
  });

  it('lists history cards with badges and clears them with confirm', () => {
    useHistoryStore.getState().seedDemo('demo script');
    useHistoryStore.getState().save('doc text', 'https://docs.google.com/document/d/x');
    render(<SetupScreen />);
    const cards = screen.getAllByTestId('history-card');
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveTextContent('Google Doc');
    expect(cards[1]).toHaveTextContent('demo');
    window.confirm = () => true;
    fireEvent.click(screen.getByText('Clear History'));
    expect(useHistoryStore.getState().items).toHaveLength(0);
  });

  it('Clear All empties the textarea and can be undone', () => {
    useRuntimeStore.getState().setScriptText('something');
    render(
      <>
        <SetupScreen />
        <Modals />
      </>,
    );
    fireEvent.click(document.getElementById('clearScriptBtn')!);
    expect(useRuntimeStore.getState().scriptText).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(useRuntimeStore.getState().scriptText).toBe('something');
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('Paste to Replace can be undone, and an empty clipboard changes nothing', async () => {
    const readText = vi.fn().mockResolvedValue('pasted text');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } });
    useRuntimeStore.getState().setScriptText('my long script');
    render(<SetupScreen />);
    const paste = async (): Promise<void> => {
      await act(async () => void fireEvent.click(document.getElementById('pasteScriptBtn')!));
    };
    await paste();
    expect(useRuntimeStore.getState().scriptText).toBe('pasted text');
    act(() =>
      useRuntimeStore
        .getState()
        .toasts.find((t) => t.id === 'undo')!
        .action!.onClick(),
    );
    expect(useRuntimeStore.getState().scriptText).toBe('my long script');
    readText.mockResolvedValue(''); // a picture, or nothing at all
    await paste();
    expect(useRuntimeStore.getState().scriptText).toBe('my long script');
    expect(useRuntimeStore.getState().toasts.map((t) => t.message)).toContain(
      "There's no text on the clipboard.",
    );
  });

  it('starting an unchanged import again keeps its connection to the Google Doc', () => {
    const url = 'https://docs.google.com/document/d/x';
    useHistoryStore.getState().save('imported text', url);
    useRuntimeStore.getState().setScriptText('imported text\n');
    render(<SetupScreen />);
    fireEvent.click(screen.getByTestId('start-button'));
    expect(useRuntimeStore.getState().googleDocUrl).toBe(url);
    expect(useHistoryStore.getState().items).toHaveLength(1);
  });

  it('the language menu opens at the chosen language and works with the keyboard', () => {
    useSettingsStore.getState().set('languageSetting', 'de-DE');
    render(<SetupScreen />);
    const toggle = document.getElementById('setupLanguageToggle')!;
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-activedescendant', 'setupLangOpt-de-DE');
    fireEvent.keyDown(toggle, { key: 'Home' });
    expect(toggle).toHaveAttribute('aria-activedescendant', 'setupLangOpt-auto');
    fireEvent.keyDown(toggle, { key: 'Enter' });
    expect(useSettingsStore.getState().languageSetting).toBe('auto');
    expect(document.getElementById('setupLanguageMenu')).toBeNull();
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect(document.getElementById('setupLanguageMenu')).toBeNull();
  });
});
