import { describe, expect, it } from 'vitest';
import { COMMAND_PHRASES, commandLanguage, commandPhrases } from '../src/command-phrases.js';
import {
  CommandVocabulary,
  commandTargetIndex,
  createCommandState,
  detectCommand,
} from '../src/commands.js';
import { splitSpoken } from '../src/text.js';
import { tokenize } from '../src/tokenizer.js';
import type { CommandName, CommandPhrases } from '../src/types.js';

const english = new CommandVocabulary();

const t = tokenize('first part here.\nsecond part here.\nthird part here.', {
  preserveFormatting: true,
});

describe('detectCommand', () => {
  it('detects the four commands and the "go to" forms', () => {
    const said = (text: string) => detectCommand(text, createCommandState(), t, 0);
    expect(said('please go next')).toEqual({ command: 'go next' });
    expect(said('go back')).toEqual({ command: 'go back' });
    expect(said('go to start')).toEqual({ command: 'go start' });
    expect(said('and go to finish')).toEqual({ command: 'go finish' });
  });

  it('needs at least two words and re-arms on non-commands', () => {
    const s = createCommandState();
    s.armed = false;
    expect(detectCommand('go', s, t, 0)).toBeNull();
    expect(s.armed).toBe(true);
    s.armed = false;
    expect(detectCommand('hello there', s, t, 0)).toBeNull();
    expect(s.armed).toBe(true);
  });

  it('fires once however often the recogniser repeats or corrects it', () => {
    const s = createCommandState();
    expect(detectCommand('go next', s, t, 0)).toEqual({ command: 'go next' });
    for (const again of ['go next', 'go text', 'go next', 'go to next', 'so go next']) {
      expect(detectCommand(again, s, t, 0), again).toBeNull();
    }
  });

  it('fires again when it is said again', () => {
    const s = createCommandState();
    expect(detectCommand('go next', s, t, 0)).toEqual({ command: 'go next' });
    expect(detectCommand('go next go', s, t, 0)).toBeNull();
    expect(detectCommand('go next go next', s, t, 0)).toEqual({ command: 'go next' });
    // delivered in one piece
    expect(detectCommand('go next go next go back', s, t, 0)).toEqual({ command: 'go back' });
    // a new transcript
    expect(detectCommand('go', createCommandState(), t, 0)).toBeNull();
    expect(detectCommand('go next', createCommandState(), t, 0)).toEqual({ command: 'go next' });
  });

  it('counts the same words again only once corrections are over', () => {
    const s = createCommandState();
    expect(detectCommand('go next', s, t, 0)).toEqual({ command: 'go next' });
    // A late final result is no new command …
    expect(detectCommand('go next', s, t, 0, undefined, true)).toBeNull();
    // … but after other words it is, once the recogniser had time to correct itself.
    expect(detectCommand('ok', s, t, 0)).toBeNull();
    expect(detectCommand('go next', s, t, 0)).toBeNull();
    expect(detectCommand('ok', s, t, 0)).toBeNull();
    expect(detectCommand('go next', s, t, 0, undefined, true)).toEqual({ command: 'go next' });
  });

  it('suppresses a command that the script itself says near the reading position', () => {
    const script = tokenize(
      'when you are done go back to the office and rest until somebody calls you for the next meeting',
      { preserveFormatting: true },
    );
    const s = createCommandState();
    expect(detectCommand('done go back', s, script, 2)).toBeNull();
    expect(s.armed).toBe(true);
    // Repeating it later in the same transcript changes nothing, wherever the reader is by then.
    expect(detectCommand('done go back', s, script, 16)).toBeNull();
    // far away from the phrase the command works
    expect(detectCommand('go back', createCommandState(), script, 16)).toEqual({
      command: 'go back',
    });
  });

  it('counts words, not line breaks and notes, when it looks for the phrase in the script', () => {
    const script = tokenize(
      'now we all go to the top.\n\n[wait for applause, then smile]\n\nhello',
      {
        preserveFormatting: true,
      },
    );
    const hello = script.findIndex((x) => x.clean === 'hello');
    expect(detectCommand('all go to the top', createCommandState(), script, hello)).toBeNull();
  });
});

describe('command aliases', () => {
  const fire = (said: string, script = t, at = 0) =>
    detectCommand(said, createCommandState(), script, at)?.command ?? null;

  it('accepts back / forward / restart and their synonyms', () => {
    expect(fire('go forward')).toBe('go next');
    expect(fire('go previous')).toBe('go back');
    expect(fire('go restart')).toBe('go start');
    expect(fire('go beginning')).toBe('go start');
    expect(fire('go top')).toBe('go start');
    expect(fire('go end')).toBe('go finish');
    expect(fire('go bottom')).toBe('go finish');
  });

  it('accepts "go to", "go the" and "go to the" forms', () => {
    expect(fire('now go to the end')).toBe('go finish');
    expect(fire('go to the beginning')).toBe('go start');
    expect(fire('go the next')).toBe('go next');
    expect(english.match(['so', 'go', 'to', 'the', 'end'])).toEqual({
      command: 'go finish',
      words: ['go', 'to', 'the', 'end'],
    });
  });

  it('rejects near misses', () => {
    expect(fire('back')).toBeNull();
    expect(fire('going back')).toBeNull();
    expect(fire('go right back')).toBeNull();
    expect(fire('go to a start')).toBeNull();
    expect(fire('go back now')).toBeNull();
    expect(fire('ago forward')).toBeNull();
    expect(english.match([])).toBeNull();
    expect(english.match(['go'])).toBeNull();
  });

  it('suppresses an alias or a long form that the script itself says nearby', () => {
    const forward = tokenize('from here we go forward with the plan and then stop', {
      preserveFormatting: true,
    });
    expect(fire('we go forward', forward, 2)).toBeNull();
    // canonical "go next" is not in the script, but the spoken alias is
    const toTheEnd = tokenize('read this all the way and go to the end of the page', {
      preserveFormatting: true,
    });
    expect(fire('go to the end', toTheEnd, 5)).toBeNull();
    expect(fire('go to the end', forward, 2)).toBe('go finish');
  });
});

describe('commandTargetIndex', () => {
  // tokens: first0 part1 here.2 br3 second4 part5 here.6 br7 third8 part9 here.10
  it('maps commands to indices', () => {
    expect(commandTargetIndex('go start', t, 5)).toBe(0);
    expect(commandTargetIndex('go finish', t, 5)).toBe(10);
    expect(commandTargetIndex('go next', t, 0)).toBe(4);
    expect(commandTargetIndex('go back', t, 6)).toBe(4);
    expect(commandTargetIndex('go back', t, 4)).toBe(0);
  });
});

describe('commands in other languages', () => {
  const languages = Object.keys(COMMAND_PHRASES);
  const commands = Object.keys(COMMAND_PHRASES['en']!) as CommandName[];

  it('every language has every command, and no phrase means two things', () => {
    expect(languages).toHaveLength(22);
    for (const language of languages) {
      const phrases = COMMAND_PHRASES[language]!;
      expect(Object.keys(phrases).sort(), language).toEqual([...commands].sort());
      const seen = new Map<string, CommandName>();
      for (const command of commands) {
        expect(phrases[command].length, `${language} ${command}`).toBeGreaterThan(0);
        for (const phrase of phrases[command]) {
          const joined = splitSpoken(phrase, language).join('');
          expect(joined, phrase).not.toBe('');
          expect(seen.get(joined) ?? command, `${language}: ${phrase}`).toBe(command);
          seen.set(joined, command);
        }
      }
    }
  });

  it('understands every phrase after other words, however the recogniser cuts it', () => {
    for (const language of languages) {
      const vocabulary = new CommandVocabulary(commandPhrases(language), language);
      for (const command of commands) {
        for (const phrase of COMMAND_PHRASES[language]![command]) {
          const words = splitSpoken(phrase, language);
          expect(vocabulary.match(['abc', ...words])?.command, phrase).toBe(command);
          const letters = [...words.join('')];
          expect(vocabulary.match(['abc', ...letters])?.command, phrase).toBe(command);
        }
      }
    }
  });

  it('one word more or less is no command where words are separated by spaces', () => {
    for (const language of languages) {
      const vocabulary = new CommandVocabulary(commandPhrases(language), language);
      for (const phrase of Object.values(COMMAND_PHRASES[language]!).flat()) {
        if (!phrase.includes(' ')) continue;
        const words = splitSpoken(phrase, language);
        expect(vocabulary.match([...words, 'abc']), phrase).toBeNull();
        expect(vocabulary.match(words.slice(-1)), phrase).toBeNull(); // never just the last word
      }
    }
  });

  it('picks the phrases by locale and falls back to English', () => {
    expect(commandLanguage('de-AT')).toBe('de');
    expect(commandLanguage('no-NO')).toBe('nb');
    expect(commandLanguage('yue-Hant-HK')).toBe('yue');
    expect(commandLanguage('cmn-Hans-CN')).toBe('zh');
    expect(commandLanguage('pl-PL')).toBe('en');
    expect(commandLanguage(undefined)).toBe('en');
  });

  it('text of the script is no command in any language', () => {
    const script = tokenize(
      'Der nächste Satz ist kurz. Hier kommt ein Satz weiter hinten im Text.',
      {
        preserveFormatting: true,
      },
    );
    const german = new CommandVocabulary(commandPhrases('de'), 'de-DE');
    const at = script.findIndex((x) => x.clean === 'ein');
    expect(detectCommand('ein satz weiter', createCommandState(), script, at, german)).toBeNull();
    expect(detectCommand('nächster absatz', createCommandState(), script, at, german)).toEqual({
      command: 'go next',
    });
  });
});

describe('words that end differently from the phrase', () => {
  const said = (text: string, locale: string): CommandName | undefined =>
    new CommandVocabulary(commandPhrases(locale), locale).match(splitSpoken(text, locale))?.command;

  it("understands what Apple's recogniser made of commands in running speech", () => {
    const heard: [locale: string, text: string, command: CommandName][] = [
      ['de-DE', 'wie wir sie gebaut haben springt zum Anfang', 'go start'],
      ['de-DE', 'gebaut haben geht zum Ende', 'go finish'],
      ['de-DE', 'gebaut haben vorigen Satz', 'previous sentence'],
      ['de-DE', 'gebaut haben spiegelt den Text', 'mirror'],
      ['de-DE', 'gebaut haben folgt der Maus', 'follow mouse'],
      ['es-ES', 'nuestra nueva aplicación frases siguiente', 'next sentence'],
      ['es-ES', 'nuestra nueva aplicación B al final', 'go finish'],
      ['es-ES', 'nuestra nueva aplicación refleja texto', 'mirror'],
      ['fr-FR', 'notre nouvelle application inversez le texte', 'mirror'],
    ];
    for (const [locale, text, command] of heard) expect(said(text, locale), text).toBe(command);
  });

  it('short words and single words have to be right', () => {
    expect(said('and then we go black', 'en-US')).toBeUndefined();
    expect(said('we will go bank', 'en-US')).toBeUndefined();
    const own = new CommandVocabulary({ 'go next': ['onward'], mirror: ['quiet mirror'] });
    expect(own.match(['onwards'])).toBeNull();
    expect(own.match(['quiet', 'mirrors'])).toEqual(
      expect.objectContaining({ command: 'mirror', words: ['quiet', 'mirrors'] }),
    );
  });

  it('no phrase is almost one for another command, in any language', () => {
    for (const [language, phrases] of Object.entries(COMMAND_PHRASES)) {
      for (const command of Object.keys(phrases) as CommandName[]) {
        const others = new CommandVocabulary({ ...phrases, [command]: [] }, language);
        for (const phrase of phrases[command]) {
          expect(others.match(splitSpoken(phrase, language)), `${language}: ${phrase}`).toBeNull();
        }
      }
    }
  });

  it('the script is the script, also when its words were heard with another ending', () => {
    const script = tokenize('Der nächste Satz ist kurz.', { preserveFormatting: true });
    const german = new CommandVocabulary(commandPhrases('de'), 'de-DE');
    for (const text of ['der nächste satz', 'der nächsten satz', 'der nächster satz'])
      expect(detectCommand(text, createCommandState(), script, 1, german), text).toBeNull();
  });
});

describe("the reader's own phrases", () => {
  const hear = (phrases: CommandPhrases, locale?: string) => {
    const vocabulary = new CommandVocabulary(phrases, locale);
    const state = createCommandState();
    return (said: string) => detectCommand(said, state, t, 0, vocabulary)?.command ?? null;
  };

  it('one word is enough, and saying it again works at once', () => {
    const say = hear({ 'go next': ['Onward!'] });
    expect(say('onward')).toBe('go next');
    expect(say('onward')).toBeNull(); // repeated by the recogniser
    expect(say('so onward')).toBeNull(); // corrected
    const again = hear({ 'go next': ['onward'] });
    expect(again('onward')).toBe('go next');
    expect(again('onward onward')).toBe('go next');
    expect(again('onward onward onward')).toBe('go next');
  });

  it('a command without phrases cannot be spoken, and the first of two equal phrases counts', () => {
    const say = hear({ 'go next': ['jump'], 'go back': ['jump'], 'go start': [] });
    expect(say('go to start')).toBeNull();
    expect(say('jump')).toBe('go next');
    expect(hear({ mirror: ['  ', '…'] })('…')).toBeNull();
  });

  it('the longest phrase wins', () => {
    const say = hear({ 'go next': ['section'], 'go back': ['last section'] });
    expect(say('last section')).toBe('go back');
  });
});

describe('sentence commands', () => {
  const script = tokenize('One two. Three four? Five\n\nSix [smile] seven. Eight nine', {
    preserveFormatting: true,
  });
  const at = (raw: string): number => script.findIndex((x) => x.raw === raw);
  const go = (command: CommandName, from: string): string =>
    script[commandTargetIndex(command, script, at(from))]!.raw;

  it('move to the next sentence, across paragraphs', () => {
    expect(go('next sentence', 'One')).toBe('Three');
    expect(go('next sentence', 'four?')).toBe('Five');
    expect(go('next sentence', 'Five')).toBe('Six');
    expect(go('next sentence', 'seven.')).toBe('Eight');
    expect(go('next sentence', 'Eight')).toBe('nine');
  });

  it('move back to the start of this sentence, then to the one before', () => {
    expect(go('previous sentence', 'nine')).toBe('Eight');
    expect(go('previous sentence', 'Eight')).toBe('Six');
    expect(go('previous sentence', 'Six')).toBe('Five');
    expect(go('previous sentence', 'Five')).toBe('Three');
    expect(go('previous sentence', 'One')).toBe('One');
  });

  it('commands for the host move nothing', () => {
    expect(go('mirror', 'four?')).toBe('four?');
    expect(go('follow mouse', 'four?')).toBe('four?');
  });
});
