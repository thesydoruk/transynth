import { prepareVoiceTtsText, type VoiceTtsMarkupStyle } from '../prepareVoiceTtsText';
import { lineSoundTags, placeSoundTags, soundTagOf } from '../soundTags';
import {
  computeVoiceTtsPayloadVersion,
  voiceTtsPayloadVersionFromPrepared,
  voiceTtsRequestText,
} from '../voiceTtsPayloadVersion';

describe('soundTagOf', () => {
  it('names the tag of the rated sounds, however the marker dresses them', () => {
    expect(soundTagOf('sigh')).toBe('sigh');
    expect(soundTagOf('Sighs.')).toBe('sigh');
    expect(soundTagOf("World's Biggest Sigh of Regret")).toBe('sigh');
    expect(soundTagOf('chuckle')).toBe('chuckle');
    expect(soundTagOf('chuckles nervously')).toBe('chuckle');
    expect(soundTagOf('Ahem')).toBe('clearing throat');
    expect(soundTagOf('Clears throat')).toBe('clearing throat');
    expect(soundTagOf('cough')).toBe('clearing throat');
    expect(soundTagOf('nervous cough')).toBe('clearing throat');
    expect(soundTagOf('gasp!')).toBe('inhale');
    expect(soundTagOf('Deep Breath')).toBe('inhale');
    expect(soundTagOf('long intake of breath')).toBe('inhale');
    expect(soundTagOf('Laughs')).toBe('laughing');
    expect(soundTagOf('nervous laughter')).toBe('laughing');
    expect(soundTagOf('giggle')).toBe('laughing');
  });

  it('tells one cough from a fit of it', () => {
    expect(soundTagOf('coughs')).toBe('clearing throat');
    expect(soundTagOf('short cough')).toBe('clearing throat');
    for (const marker of ['Coughing', 'cough cough', 'hacking cough', 'more coughing']) {
      expect(soundTagOf(marker)).toBe('coughing');
    }
  });

  it('leaves every other direction untagged', () => {
    for (const marker of ['groan', 'heavy breathing', 'gasping', 'static', 'whispering']) {
      expect(soundTagOf(marker)).toBeNull();
    }
  });

  it('gives no tag to a marker that names two sounds or a sound someone else makes', () => {
    expect(soundTagOf('chuckles, sighs')).toBeNull();
    expect(soundTagOf('baby giggles')).toBeNull();
    expect(soundTagOf('Debby laughs')).toBeNull();
  });
});

describe('lineSoundTags', () => {
  it('pairs the source marker with the translation block that stands in its place', () => {
    expect(lineSoundTags('*sigh* Fine.', '*зітхає* Гаразд.')).toEqual(['sigh']);
    expect(lineSoundTags('*groan* Fine. *chuckle*', '*стогне* Гаразд. *смішок*')).toEqual([
      null,
      'chuckle',
    ]);
  });

  it('gives up when the blocks cannot be paired or the line has two sounds to make', () => {
    expect(lineSoundTags('*sigh* Fine.', 'Ех, гаразд.')).toBeNull();
    expect(lineSoundTags('Sigh. Fine. *Clears Throat*', '*Зітхання*. Гаразд. *Кхм*')).toBeNull();
    expect(lineSoundTags('*cough* Fine. *cough*', '*кашель* Гаразд. *кашель*')).toBeNull();
    expect(lineSoundTags('Fine. *groan*', 'Гаразд. *стогне*')).toBeNull();
    expect(lineSoundTags(null, '*зітхає* Гаразд.')).toBeNull();
  });
});

describe('placeSoundTags', () => {
  const trim = (segment: string): string => segment.trim();

  it('puts the tag where the block stood, at the start, inside and at the end', () => {
    expect(placeSoundTags('*зітхає* Ми загрузли.', ['sigh'], trim)).toBe('[sigh] Ми загрузли.');
    expect(placeSoundTags('Так. *зітхає* Іди.', ['sigh'], trim)).toBe('Так. [sigh] Іди.');
    expect(placeSoundTags('Шкода. *зітхає*', ['sigh'], trim)).toBe('Шкода. [sigh]');
  });

  it('drops a block that has no tag', () => {
    expect(placeSoundTags('*стогне* Гаразд. *смішок*', [null, 'chuckle'], trim)).toBe(
      'Гаразд. [chuckle]',
    );
  });

  it('keeps the punctuation around the block in order', () => {
    expect(placeSoundTags('*Кхм*. Не "містер Рон".', ['clearing throat'], trim)).toBe(
      '[clearing throat] Не "містер Рон".',
    );
    expect(placeSoundTags('*зітхає*... Гаразд.', ['sigh'], trim)).toBe('[sigh]... Гаразд.');
    expect(placeSoundTags("Ми їх з'їли б. *смішок*.", ['chuckle'], trim)).toBe(
      "Ми їх з'їли б. [chuckle].",
    );
  });
});

describe('sound tags in the TTS payload', () => {
  const line = {
    lineSource: 'A new patient. *sigh* A new file to open.',
    translation: 'Новий пацієнт. *зітхає* Ще одна картка.',
    speakerSource: 'A new patient. *sigh* A new file to open.',
  };
  const synthesize = (input: Parameters<typeof prepareVoiceTtsText>[0]) => {
    const prepared = prepareVoiceTtsText(input);
    if (prepared.action !== 'synthesize') throw new Error('expected a spoken line');
    return prepared;
  };

  it('sends the tag to TTS and keeps it out of the spoken text and the reference transcript', () => {
    const prepared = synthesize({ ...line, soundTags: true });
    expect(prepared.text).toBe('Новий пацієнт. Ще одна картка.');
    expect(prepared.speakerText).toBe('A new patient. A new file to open.');
    expect(voiceTtsRequestText(prepared)).toBe('Новий пацієнт. [sigh] Ще одна картка.');
  });

  it('stands behind the effort tag when the line has both', () => {
    const prepared = synthesize({
      lineSource: '*sigh* Fine! (shouting)',
      translation: '*зітхає* Гаразд! (крик)',
      speakerSource: null,
      effortTag: 'shouting',
      soundTags: true,
    });
    expect(voiceTtsRequestText(prepared)).toBe('[shouting] [sigh] Гаразд!');
  });

  it('removes the tone tags of the translation and keeps its own', () => {
    const prepared = synthesize({
      lineSource: '*chuckle* Sure.',
      translation: '[Сарказм] *смішок* Авжеж.',
      speakerSource: null,
      soundTags: true,
    });
    expect(voiceTtsRequestText(prepared)).toBe('[chuckle] Авжеж.');
  });

  it('changes nothing while the game has sound tags off', () => {
    const off = synthesize(line);
    expect(off.taggedText).toBeUndefined();
    expect(voiceTtsPayloadVersionFromPrepared(off, 'uk')).toBe(
      computeVoiceTtsPayloadVersion({
        text: 'Новий пацієнт. Ще одна картка.',
        speakerText: 'A new patient. A new file to open.',
        language: 'uk',
      }),
    );
  });

  it('stamps a tagged line differently and a line without a sound marker as before', () => {
    const on = synthesize({ ...line, soundTags: true });
    expect(voiceTtsPayloadVersionFromPrepared(on, 'uk')).not.toBe(
      voiceTtsPayloadVersionFromPrepared(synthesize(line), 'uk'),
    );
    const plain = { lineSource: 'Fine. *groan*', translation: 'Гаразд. *стогне*' };
    expect(
      voiceTtsPayloadVersionFromPrepared(
        synthesize({ ...plain, speakerSource: null, soundTags: true }),
        'uk',
      ),
    ).toBe(voiceTtsPayloadVersionFromPrepared(synthesize({ ...plain, speakerSource: null }), 'uk'));
  });

  it('is not applied where `*…*` is emphasis and not a stage direction', () => {
    const italics: VoiceTtsMarkupStyle = {
      stripEmphasis: (text) => text.replace(/\*([^*]+)\*/g, '$1'),
      emphasisLineIsNonSpeech: false,
      restoreCensoredSpeech: (text) => text,
    };
    const prepared = synthesize({
      lineSource: 'You *sigh* and go on.',
      translation: 'Ти *зітхаєш* і йдеш далі.',
      speakerSource: null,
      markup: italics,
      soundTags: true,
    });
    expect(prepared.taggedText).toBeUndefined();
    expect(prepared.text).toBe('Ти зітхаєш і йдеш далі.');
  });
});
