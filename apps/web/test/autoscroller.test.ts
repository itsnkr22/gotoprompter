import { tokenize } from '@gotoprompter/prompter-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { samePlace } from '../src/script/same-place';
import { AutoScroller } from '../src/scroll/autoscroller';
import { DEFAULT_SETTINGS } from '../src/state/settings';
import type { Settings } from '../src/state/settings';

function fakeController(script: string) {
  const tokens = tokenize(script, { preserveFormatting: true });
  let index = 0;
  return {
    tokens,
    get index() {
      return index;
    },
    get finished() {
      return index >= tokens.length;
    },
    setIndexFromScroller(i: number) {
      index = i;
    },
  };
}

describe('AutoScroller (web wrapper)', () => {
  const settings: Settings = { ...DEFAULT_SETTINGS, scrollingMode: 'constant', scrollSpeed: 6 };
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('advances in constant mode and calls onEnd at the end', async () => {
    const controller = fakeController('aaa bbb');
    const onEnd = vi.fn();
    const s = new AutoScroller({
      controller: () => controller as never,
      getSettings: () => settings,
      getAudioDeviceId: () => null,
      onEnd,
    });
    expect(await s.start()).toBe(true);
    expect(s.running).toBe(true);
    vi.advanceTimersByTime(1000); // 30 chars/s → both words
    expect(controller.index).toBe(2);
    expect(onEnd).toHaveBeenCalled();
    expect(s.running).toBe(false);
  });

  it('goes on to the end when the script is cut into words again on the way', async () => {
    const text = Array.from({ length: 20 }, (_, i) => `Line ${i} is here.`).join('\n\n');
    const cut = (preserveFormatting: boolean) => tokenize(text, { preserveFormatting });
    let tokens = cut(false);
    let index = 0;
    const controller = {
      get tokens() {
        return tokens;
      },
      get index() {
        return index;
      },
      get finished() {
        return index >= tokens.length;
      },
      setIndexFromScroller: (i: number) => (index = i),
    };
    const onEnd = vi.fn();
    const s = new AutoScroller({
      controller: () => controller as never,
      getSettings: () => settings,
      getAudioDeviceId: () => null,
      onEnd,
    });
    await s.start();
    vi.advanceTimersByTime(2000);
    const word = tokens[index]!.raw;
    const next = cut(true); // the reader switched Preserve Formatting on
    index = samePlace(tokens, next, index);
    tokens = next;
    expect(tokens[index]!.raw).toBe(word);
    vi.advanceTimersByTime(60_000);
    expect(index).toBe(tokens.length);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('goes on with another microphone when the one in use is unplugged', async () => {
    const context = {
      state: 'running',
      createAnalyser: () => ({ frequencyBinCount: 4, getByteTimeDomainData: vi.fn() }),
      createMediaStreamSource: () => ({ connect: vi.fn() }),
      close: () => Promise.resolve(),
    };
    vi.stubGlobal(
      'AudioContext',
      vi.fn(function () {
        return context;
      }),
    );
    const made: { track: MediaStreamTrack; unplug: () => void }[] = [];
    const getUserMedia = vi.fn(async () => {
      const track = Object.assign(new EventTarget(), { stop: vi.fn() });
      made.push({
        track: track as never,
        unplug: () => void track.dispatchEvent(new Event('ended')),
      });
      return { getTracks: () => [track], getAudioTracks: () => [track] };
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    });
    const onTrackEnded = vi.fn();
    const s = new AutoScroller({
      controller: () => fakeController('a b c') as never,
      getSettings: () => ({ ...settings, scrollingMode: 'sound' }),
      getAudioDeviceId: () => 'headset',
      onEnd: vi.fn(),
      onTrackEnded,
    });
    expect(await s.start()).toBe(true);
    made[0]!.unplug();
    await vi.advanceTimersByTimeAsync(0);
    expect(getUserMedia).toHaveBeenLastCalledWith({ audio: true });
    expect(s.running).toBe(true);
    expect(onTrackEnded).not.toHaveBeenCalled();
    getUserMedia.mockRejectedValue(new Error('no microphone left'));
    made[1]!.unplug();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.running).toBe(false);
    expect(onTrackEnded).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('switches off a microphone that is granted after stop()', async () => {
    let grant!: (stream: unknown) => void;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: () => new Promise((resolve) => (grant = resolve)) },
    });
    const s = new AutoScroller({
      controller: () => fakeController('a b') as never,
      getSettings: () => ({ ...settings, scrollingMode: 'sound' }),
      getAudioDeviceId: () => null,
      onEnd: vi.fn(),
    });
    const started = s.start();
    s.stop();
    const track = { stop: vi.fn() };
    grant({ getTracks: () => [track], getAudioTracks: () => [track] });
    expect(await started).toBe(false);
    expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it('refuses to start in voice mode and when there is no controller', async () => {
    const s = new AutoScroller({
      controller: () => null,
      getSettings: () => settings,
      getAudioDeviceId: () => null,
      onEnd: vi.fn(),
    });
    expect(await s.start()).toBe(false);
    const s2 = new AutoScroller({
      controller: () => fakeController('a') as never,
      getSettings: () => ({ ...settings, scrollingMode: 'voice' }),
      getAudioDeviceId: () => null,
      onEnd: vi.fn(),
    });
    expect(await s2.start()).toBe(false);
  });

  it('returns false when the microphone is denied in sound mode', async () => {
    const soundSettings: Settings = { ...settings, scrollingMode: 'sound' };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn().mockRejectedValue(new Error('denied')) },
    });
    const s = new AutoScroller({
      controller: () => fakeController('a b') as never,
      getSettings: () => soundSettings,
      getAudioDeviceId: () => null,
      onEnd: vi.fn(),
    });
    expect(await s.start()).toBe(false);
    expect(s.running).toBe(false);
  });

  it('stop() invalidates an in-flight start (session id)', async () => {
    const soundSettings: Settings = { ...settings, scrollingMode: 'sound' };
    let resolve!: (v: MediaStream) => void;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockReturnValue(new Promise<MediaStream>((r) => (resolve = r))),
      },
    });
    const s = new AutoScroller({
      controller: () => fakeController('a b') as never,
      getSettings: () => soundSettings,
      getAudioDeviceId: () => null,
      onEnd: vi.fn(),
    });
    const p = s.start();
    s.stop();
    const stream = { getTracks: () => [], getAudioTracks: () => [] } as unknown as MediaStream;
    // AudioContext is not available in jsdom; the gate's start would throw and start() returns false
    resolve(stream);
    expect(await p).toBe(false);
    expect(s.running).toBe(false);
  });
});
