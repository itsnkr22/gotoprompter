import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadScript, resetApp } from '../src/script/load-script';
import { services } from '../src/services';
import { useRuntimeStore } from '../src/state/runtime';
import { DEFAULT_SETTINGS, useSettingsStore } from '../src/state/settings';
import {
  discardRecordings,
  deliverRecording,
  enterVideoMode,
  exitVideoMode,
  flipCamera,
  handleDeviceChange,
  recorder,
  startRecording,
} from '../src/video/video-mode';

class FakeTrack extends EventTarget {
  readyState: 'live' | 'ended' = 'live';
  constructor(readonly kind: 'video' | 'audio') {
    super();
  }
  stop(): void {
    this.readyState = 'ended';
  }
}
class FakeStream {
  readonly tracks: FakeTrack[];
  constructor({ audio }: MediaStreamConstraints) {
    this.tracks = [new FakeTrack('video'), ...(audio ? [new FakeTrack('audio')] : [])];
  }
  getTracks = (): FakeTrack[] => this.tracks;
  getVideoTracks = (): FakeTrack[] => this.tracks.filter((t) => t.kind === 'video');
  getAudioTracks = (): FakeTrack[] => this.tracks.filter((t) => t.kind === 'audio');
  get live(): boolean {
    return this.tracks.some((t) => t.readyState === 'live');
  }
}

let opened: FakeStream[] = [];
let open: (c: MediaStreamConstraints) => Promise<FakeStream>;
const lightsOn = (): number => opened.filter((s) => s.live).length;
const messages = (): string => useRuntimeStore.getState().toasts.map((t) => t.message).join('|'); // prettier-ignore

describe('video mode', () => {
  beforeEach(() => {
    vi.stubGlobal('MediaRecorder', class {});
    document.body.innerHTML = '<div id="prompterContainer"><video id="videoPreview"></video></div>';
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    useRuntimeStore.getState().reset();
    useSettingsStore.setState({ ...DEFAULT_SETTINGS });
    useRuntimeStore.getState().setPhase('prompter');
    services.controller = null;
    services.speech = null;
    opened = [];
    open = (c) => {
      const stream = new FakeStream(c);
      opened.push(stream);
      return Promise.resolve(stream);
    };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: (c: MediaStreamConstraints) => open(c) },
    });
  });
  afterEach(() => {
    exitVideoMode();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('turns the camera off again when the reader left while the browser was asking', async () => {
    let answer!: () => void;
    const usual = open;
    open = async (c) => {
      await new Promise<void>((resolve) => (answer = resolve));
      return usual(c);
    };
    const entering = enterVideoMode();
    expect(useRuntimeStore.getState().cameraBusy).toBe(true);
    resetApp();
    loadScript('another script'); // and is prompting again by now
    answer();
    expect(await entering).toBe(false);
    expect(lightsOn()).toBe(0);
    expect(useRuntimeStore.getState().videoMode).toBe(false);
    expect(useRuntimeStore.getState().cameraBusy).toBe(false);
  });

  it('closes the camera when Video mode ends during a switch', async () => {
    await enterVideoMode();
    const flipping = flipCamera();
    exitVideoMode();
    await flipping;
    expect(lightsOn()).toBe(0);
    expect(recorder.stream).toBeNull();
    expect(messages()).toBe('');
  });

  it('does not record while the camera is being switched', async () => {
    await enterVideoMode();
    const start = vi.spyOn(recorder, 'start').mockImplementation(() => {});
    const flipping = flipCamera();
    startRecording();
    expect(start).not.toHaveBeenCalled();
    await flipping;
    startRecording();
    expect(start).toHaveBeenCalledTimes(1);
    expect(lightsOn()).toBe(1);
  });

  it('phones that open one camera at a time: closes the first, then opens the second', async () => {
    await enterVideoMode();
    const usual = open;
    open = (c) =>
      lightsOn() > 0 ? Promise.reject(new DOMException('busy', 'NotReadableError')) : usual(c);
    await flipCamera();
    expect(useRuntimeStore.getState().facingMode).toBe('environment');
    expect(lightsOn()).toBe(1);
    expect(recorder.stream).toBe(opened[1]);
    expect(messages()).toBe('');
  });

  it('returns to the camera that worked when there is no other', async () => {
    await enterVideoMode();
    const usual = open;
    open = (c) =>
      (c.video as MediaTrackConstraints).facingMode === 'environment'
        ? Promise.reject(new DOMException('none', 'OverconstrainedError'))
        : usual(c);
    await flipCamera();
    expect(useRuntimeStore.getState().facingMode).toBe('user');
    expect(useRuntimeStore.getState().videoMode).toBe(true);
    expect(lightsOn()).toBe(1);
    expect(messages()).toContain('only one camera');
  });

  it('switches cameras without sound when the microphone is blocked', async () => {
    const usual = open;
    open = (c) => (c.audio ? Promise.reject(new DOMException('no', 'NotAllowedError')) : usual(c));
    await enterVideoMode();
    await flipCamera();
    expect(useRuntimeStore.getState().facingMode).toBe('environment');
    expect(lightsOn()).toBe(1);
  });

  it('a new microphone in the settings restarts listening through the session', async () => {
    const speech = { restart: vi.fn(), start: vi.fn(), stop: vi.fn() };
    services.speech = speech as never;
    useRuntimeStore.getState().setListening(true);
    await handleDeviceChange();
    expect(speech.restart).toHaveBeenCalledTimes(1);
    expect(speech.start).not.toHaveBeenCalled();
    services.speech = null;
  });

  describe('in an iPhone home-screen app', () => {
    const shared: string[][] = [];
    beforeEach(() => {
      shared.length = 0;
      discardRecordings();
      vi.stubGlobal('navigator', {
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)',
        platform: 'iPhone',
        maxTouchPoints: 5,
        standalone: true,
        canShare: () => true,
        share: ({ files }: { files: File[] }) => {
          shared.push(files.map((f) => f.name));
          return Promise.resolve();
        },
      });
    });
    const take = (name: string): void => deliverRecording(new Blob([name]), name);
    const save = async (): Promise<void> => {
      useRuntimeStore
        .getState()
        .toasts.find((t) => t.id === 'recordingReady')!
        .action!.onClick();
      await Promise.resolve();
      await Promise.resolve();
    };

    it('keeps every take until it is saved', async () => {
      take('take-1.mp4');
      take('take-2.mp4');
      expect(messages()).toContain('2 recordings are ready.');
      await save();
      expect(shared).toEqual([['take-1.mp4', 'take-2.mp4']]);
      expect(messages()).toBe('');
      take('take-3.mp4');
      await save();
      expect(shared[1]).toEqual(['take-3.mp4']);
    });
  });
});
