import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handlePrompterKey } from '../src/prompter/keyboard';
import { services } from '../src/services';
import { useRuntimeStore } from '../src/state/runtime';

function key(k: string, target?: HTMLElement, repeat = false): KeyboardEvent {
  const e = new KeyboardEvent('keydown', { key: k, cancelable: true, repeat });
  if (target) Object.defineProperty(e, 'target', { value: target });
  return e;
}

describe('prompter shortcuts', () => {
  const controller = { navigateParagraph: vi.fn(), step: vi.fn(), restart: vi.fn() };
  beforeEach(() => {
    useRuntimeStore.getState().reset();
    useRuntimeStore.getState().setPhase('prompter');
    services.controller = controller as never;
    services.speech = { start: vi.fn(), stop: vi.fn() } as never;
    vi.clearAllMocks();
  });

  it('ignores keys outside the prompter, in inputs, and while a modal is open', () => {
    const input = document.createElement('input');
    expect(handlePrompterKey(key('r', input))).toBe(false);
    useRuntimeStore.getState().openModalId('browserUnsupported');
    expect(handlePrompterKey(key('r'))).toBe(false);
    useRuntimeStore.getState().closeModal();
    useRuntimeStore.getState().setPhase('setup');
    expect(handlePrompterKey(key('r'))).toBe(false);
  });

  it('Escape closes the settings from every control in them', () => {
    const panel = document.createElement('aside');
    panel.id = 'settingsPanel';
    const controls = ['checkbox', 'range', 'color'].map((type) =>
      Object.assign(document.createElement('input'), { type }),
    );
    for (const control of [...controls, document.createElement('select')]) {
      panel.appendChild(control);
      useRuntimeStore.getState().toggleSettings(true);
      expect(handlePrompterKey(key('Escape', control)), control.type).toBe(true);
      expect(useRuntimeStore.getState().settingsOpen, control.type).toBe(false);
      // The keys that work the control stay with it.
      for (const own of [' ', 'ArrowLeft', 'ArrowDown'])
        expect(handlePrompterKey(key(own, control)), `${control.type} ${own}`).toBe(false);
    }
    expect(controller.step).not.toHaveBeenCalled();
  });

  it('S closes the settings, but in a list it looks for an entry', () => {
    const toggle = Object.assign(document.createElement('input'), { type: 'checkbox' });
    useRuntimeStore.getState().toggleSettings(true);
    expect(handlePrompterKey(key('s', document.createElement('select')))).toBe(false);
    expect(useRuntimeStore.getState().settingsOpen).toBe(true);
    expect(handlePrompterKey(key('s', toggle))).toBe(true);
    expect(useRuntimeStore.getState().settingsOpen).toBe(false);
  });

  it('maps arrows, S, Escape and R', () => {
    expect(handlePrompterKey(key('ArrowLeft'))).toBe(true);
    expect(controller.navigateParagraph).toHaveBeenCalledWith(-1);
    handlePrompterKey(key('ArrowRight'));
    expect(controller.navigateParagraph).toHaveBeenCalledWith(1);
    handlePrompterKey(key('ArrowDown'));
    expect(controller.step).toHaveBeenCalledWith(1);
    handlePrompterKey(key('R'));
    expect(controller.restart).toHaveBeenCalled();
    handlePrompterKey(key('s'));
    expect(useRuntimeStore.getState().settingsOpen).toBe(true);
    handlePrompterKey(key('Escape'));
    expect(useRuntimeStore.getState().settingsOpen).toBe(false);
    expect(useRuntimeStore.getState().phase).toBe('prompter');
    handlePrompterKey(key('Escape'));
    expect(useRuntimeStore.getState().phase).toBe('setup');
  });

  it('Space toggles the mic and prevents default', () => {
    const e = key(' ');
    expect(handlePrompterKey(e)).toBe(true);
    expect(e.defaultPrevented).toBe(true);
  });

  it('a key that is held down acts once, except the arrows', () => {
    const held = key(' ', undefined, true);
    expect(handlePrompterKey(held)).toBe(true);
    expect(held.defaultPrevented).toBe(true); // the page must not scroll either
    expect(services.speech!.start).not.toHaveBeenCalled();
    handlePrompterKey(key('s', undefined, true));
    expect(useRuntimeStore.getState().settingsOpen).toBe(false);
    handlePrompterKey(key('ArrowDown', undefined, true));
    expect(controller.step).toHaveBeenCalledWith(1);
  });

  it('leaves Space to a focused button and the other keys to the settings', () => {
    const panel = document.createElement('aside');
    panel.id = 'settingsPanel';
    const inPanel = panel.appendChild(document.createElement('button'));
    const inDock = document.createElement('button');
    expect(handlePrompterKey(key(' ', inDock))).toBe(false);
    expect(handlePrompterKey(key('ArrowDown', inDock))).toBe(true);
    expect(handlePrompterKey(key('ArrowRight', inPanel))).toBe(false);
    expect(handlePrompterKey(key('r', inPanel))).toBe(false);
    expect(controller.restart).not.toHaveBeenCalled();
    useRuntimeStore.getState().toggleSettings(true);
    expect(handlePrompterKey(key('Escape', inPanel))).toBe(true);
    expect(useRuntimeStore.getState().settingsOpen).toBe(false);
  });
});
