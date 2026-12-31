import { describe, expect, it } from 'vitest';
import { isSimilar, Matcher } from '../src/matcher.js';
import { tokenize } from '../src/tokenizer.js';

const mk = (script: string, lookaheadWords = 5, preserveFormatting = true) =>
  new Matcher(tokenize(script, { preserveFormatting }), { lookaheadWords });

describe('the last word', () => {
  // What Apple's recogniser wrote for "動画でお会いしましょう". It cuts words differently from ICU.
  it('of a script without spaces may be several pieces that were misheard', () => {
    const script = '今日は晴れです。また次の動画でお会いしましょう。';
    const m = new Matcher(tokenize(script, { preserveFormatting: true, locale: 'ja-JP' }), {
      lookaheadWords: 5,
      locale: 'ja-JP',
    });
    const said = '今日は晴れですまた次の動画で会しましょ';
    for (let end = 1; end <= said.length; end++) m.feedTranscript(said.slice(0, end));
    m.feedTranscript(said);
    expect(m.isFinished()).toBe(true);
  });

  it('waits until enough of it was heard', () => {
    const m = mk('thank you for your cooperation');
    m.feedTranscript('thank you for your');
    expect(m.feedTranscript('thank you for your cor')).toEqual({ type: 'none' });
    expect(m.feedTranscript('thank you for your corporate')).toEqual({ type: 'near', index: 5 });
  });

  it('is not over when the reader was sent there', () => {
    const m = mk('one two three four five');
    m.setIndex(4);
    expect(m.feedTranscript('something else')).toEqual({ type: 'none' });
    expect(m.isFinished()).toBe(false);
  });
});

describe('Matcher near window', () => {
  it('advances word by word on a growing interim transcript', () => {
    const m = mk('the quick brown fox jumps');
    expect(m.feedTranscript('the')).toEqual({ type: 'near', index: 1 });
    expect(m.feedTranscript('the quick')).toEqual({ type: 'near', index: 2 });
    expect(m.feedTranscript('the quick brown')).toEqual({ type: 'near', index: 3 });
    expect(m.feedTranscript('the quick brown')).toEqual({ type: 'none' });
  });

  it('starts at the first speakable token and skips notes', () => {
    const m = mk('[intro] hello [pause] world');
    expect(m.currentIndex).toBe(1);
    expect(m.feedTranscript('hello')).toEqual({ type: 'near', index: 3 });
  });

  it('moves past every word it heard, however many arrive at once', () => {
    const m = mk('one two three four five six seven');
    expect(m.feedTranscript('one two three')).toEqual({ type: 'near', index: 3 });
    expect(m.feedTranscript('one two three four five six')).toEqual({ type: 'near', index: 6 });
  });

  it('uses every spoken word once: repeated and final results change nothing', () => {
    const m = mk('what if the cat sat, and what if the cat stood up again?');
    expect(m.feedTranscript('what if the cat')).toEqual({ type: 'near', index: 4 });
    for (let i = 0; i < 5; i++) expect(m.feedTranscript('what if the cat').type).toBe('none');
    expect(m.currentIndex).toBe(4);
  });

  it('lookahead limits how far one word may skip', () => {
    expect(mk('alpha bravo charlie delta', 1).feedTranscript('charlie')).toEqual({ type: 'none' });
    expect(mk('alpha bravo charlie delta', 5).feedTranscript('charlie').type).toBe('near');
    expect(mk('alpha bravo the charlie delta', 5).feedTranscript('the')).toEqual({ type: 'none' });
  });

  it('a common word heard among others does not move the script', () => {
    const m = mk('the harbour opens at six');
    m.feedTranscript('well so i think that the');
    expect(m.currentIndex).toBeLessThanOrEqual(1);
  });

  it('words said before a tap cannot undo it', () => {
    const m = mk('read this first line aloud and then the second line follows');
    m.feedTranscript('read this first line aloud and then the');
    m.setIndex(2);
    expect(m.feedTranscript('read this first line aloud and then the')).toEqual({ type: 'none' });
    expect(m.feedTranscript('read this first line aloud and then the first line').type).toBe(
      'near',
    );
    expect(m.currentIndex).toBe(4);
  });

  it('follows on after a new utterance and after dropped words', () => {
    const m = mk('one two three four five six seven eight');
    m.feedTranscript('one two three four');
    expect(m.forget('one two')).toBe(2);
    expect(m.feedTranscript('three four five').type).toBe('near');
    expect(m.currentIndex).toBe(5);
    m.beginUtterance();
    m.feedTranscript('six');
    expect(m.currentIndex).toBe(6);
    m.noteHeard('six go next');
    expect(m.feedTranscript('six go next')).toEqual({ type: 'none' });
  });

  it('notices a new transcript even when nobody says so', () => {
    const m = mk('hi everyone welcome back to the show about boats');
    m.feedTranscript('hi everyone');
    m.feedTranscript('welcome');
    expect(m.feedTranscript('welcome back')).toEqual({ type: 'near', index: 4 });
  });

  it('matches compounds, split words and small slips', () => {
    const m = mk('Our voice-following app recognises everybody.');
    m.feedTranscript('our voice following app recognizes every body');
    expect(m.isFinished()).toBe(true);
    expect(isSimilar('colour', 'color')).toBe(true);
    expect(isSimilar('videos', 'video')).toBe(true);
    expect(isSimilar('then', 'when')).toBe(false);
    expect(isSimilar('cat', 'car')).toBe(false);
  });

  it('reports finished past the end, and only a re-read moves it again', () => {
    const m = mk('first we bake then we taste the warm bread together');
    m.feedTranscript('first we bake then we taste the warm bread together');
    expect(m.isFinished()).toBe(true);
    expect(m.feedTranscript('first we bake then we taste the warm bread together thanks')).toEqual({
      type: 'finished',
    });
    m.beginUtterance();
    expect(m.feedTranscript('then we taste the warm').type).toBe('jump');
    expect(m.tokens[m.currentIndex]!.clean).toBe('bread');
  });

  it('setIndex clamps; restart goes to the first speakable', () => {
    const m = mk('[x] a b c');
    m.setIndex(99);
    expect(m.isFinished()).toBe(true);
    m.restart();
    expect(m.currentIndex).toBe(1);
    m.setIndex(-5);
    expect(m.currentIndex).toBe(1);
  });

  it('ignores empty transcripts', () => {
    const m = mk('a b');
    expect(m.feedTranscript('   ')).toEqual({ type: 'none' });
  });
});

describe('Matcher whole-script re-anchor', () => {
  const script = [
    'welcome to the show today we talk about rockets.',
    'first the engines produce enormous thrust during launch.',
    'second the guidance computer steers the vehicle precisely.',
    'finally the capsule returns safely to earth.',
  ].join('\n');

  it('jumps forward when three consecutive words from a later paragraph are spoken', () => {
    const m = mk(script);
    const r = m.feedTranscript('blah blah guidance computer steers');
    expect(r.type).toBe('jump');
    expect(m.tokens[m.currentIndex]!.clean).toBe('the');
    expect(m.tokens[m.currentIndex - 1]!.clean).toBe('steers');
  });

  it('does not jump on one or two words', () => {
    const m = mk(script);
    expect(m.feedTranscript('capsule returns')).toEqual({ type: 'none' });
    expect(m.feedTranscript('xx guidance computer')).toEqual({ type: 'none' });
  });

  it('does not jump on a trigram with fewer than two non-stopwords', () => {
    const m = mk('start here now. we speak of the and more things. later words go on.');
    m.setIndex(11); // 'later' — the near window holds no stopwords from the phrase
    expect(m.feedTranscript('of the and')).toEqual({ type: 'none' });
    expect(m.feedTranscript('speak of the')).toEqual({ type: 'none' });
    expect(m.feedTranscript('now we speak').type).toBe('jump');
  });

  it('jumps backward (near) with a trigram', () => {
    const m = mk(script);
    m.setIndex(30);
    const r = m.feedTranscript('engines produce enormous');
    expect(r.type).toBe('jump');
    expect(m.currentIndex).toBeLessThan(30);
    expect(m.tokens[m.currentIndex]!.clean).toBe('thrust');
  });

  it('far backward jumps need four words', () => {
    const filler = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
    const m = mk(`alpha beta gamma delta ${filler} omega`);
    m.setIndex(60);
    expect(m.feedTranscript('beta gamma delta')).toEqual({ type: 'none' });
    const r = m.feedTranscript('alpha beta gamma delta');
    expect(r.type).toBe('jump');
    expect(m.currentIndex).toBe(4);
  });

  it('prefers the nearest place when a phrase repeats', () => {
    const middle = Array.from({ length: 30 }, (_, i) => `filler${i}`).join(' ');
    const m = mk(`fresh warm bread today. ${middle} fresh warm bread tomorrow. ${middle}`);
    m.setIndex(44);
    expect(m.feedTranscript('fresh warm bread').type).toBe('jump');
    expect(m.tokens[m.currentIndex]!.clean).toBe('tomorrow');
  });

  it('stays when the phrase just read also stands elsewhere', () => {
    const middle = Array.from({ length: 40 }, (_, i) => `filler${i}`).join(' ');
    const m = mk(`this is morning bread radio. ${middle} this was morning bread radio.`);
    m.feedTranscript('this is morning bread radio');
    const here = m.currentIndex;
    m.beginUtterance();
    expect(m.feedTranscript('morning bread radio')).toEqual({ type: 'none' });
    expect(m.currentIndex).toBe(here);
  });

  it('can be told to stay in the neighbourhood', () => {
    const m = new Matcher(tokenize(script, { preserveFormatting: true }), {
      lookaheadWords: 5,
      wholeScript: false,
    });
    expect(m.feedTranscript('guidance computer steers the vehicle')).toEqual({ type: 'none' });
  });

  it('does not count landing on the current position as a jump', () => {
    const m = mk('one two three four five');
    m.setIndex(3);
    expect(m.feedTranscript('one two three')).toEqual({ type: 'none' });
  });
});

/** Reads a text aloud to the matcher the way recognisers deliver it, and checks the place after each word. */
describe('reading a whole text', () => {
  const text = `Hi everyone, and welcome back to the channel. Today I'm going to show you how we built our new app,
    and why we think it's going to change the way you record videos.

    When you record a video, you have to remember what you want to say. And when you forget what you want to say,
    you have to start again. So we asked ourselves a simple question. What if the script could follow you? What if
    you could look at the camera, talk the way you normally talk, and the words would just be there?

    If you pause, it pauses. If you skip ahead, it skips ahead. And if you go back, it goes back. Thank you, thank
    you for your time, and thank you for your trust.`;
  const tokens = tokenize(text, { preserveFormatting: true, locale: 'en-US' });
  const spoken = tokens.filter((t) => !t.skip);

  /** Feeds `sizes`-word pieces; `twice` repeats every result, as finals repeat the last interim. */
  const read = (sizes: number[], twice: boolean, perUtterance = Infinity) => {
    const m = new Matcher(tokens, { lookaheadWords: 5, locale: 'en-US' });
    const wrong: string[] = [];
    let from = 0;
    let to = 0;
    for (let i = 0; to < spoken.length; i++) {
      to = Math.min(spoken.length, to + sizes[i % sizes.length]!);
      const said = spoken.slice(from, to).map((t) => t.raw);
      for (let k = 0; k < (twice ? 2 : 1); k++) m.feedTranscript(said.join(' '));
      const next = spoken[to]?.index ?? tokens.length;
      if (m.currentIndex !== next) wrong.push(`after "${said.slice(-4).join(' ')}"`);
      if (to - from >= perUtterance) {
        m.beginUtterance();
        from = to;
      }
    }
    return wrong;
  };

  it('stays on the word, one word at a time', () => expect(read([1], false)).toEqual([]));
  it('stays on the word when results repeat', () => expect(read([1], true)).toEqual([]));
  it('stays on the word in bursts', () => expect(read([4, 1, 7, 2, 9], true)).toEqual([]));
  it('stays on the word across utterances', () => expect(read([1, 2], true, 11)).toEqual([]));
});
