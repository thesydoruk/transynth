import {
  buildSynthesisForm,
  readSynthWarning,
  readVoiceSimilarity,
  TTS_SYNTH_WARNING_HEADER,
  TTS_VOICE_SIMILARITY_HEADER,
} from '../ttsClient';

describe('buildSynthesisForm', () => {
  it('includes speaker_text when reference transcript is provided', () => {
    const form = buildSynthesisForm('Привіт.', Buffer.from('RIFF'), {
      language: 'uk',
      speakerText: 'Hello there.',
    });

    expect(form.get('text')).toBe('Привіт.');
    expect(form.get('language')).toBe('uk');
    expect(form.get('speaker_text')).toBe('Hello there.');
    expect(form.get('backend')).toBe('fish-speech');
    expect(form.get('speaker_wav')).toBeInstanceOf(Blob);
  });

  it('omits speaker_text when reference transcript is empty', () => {
    const form = buildSynthesisForm('Привіт.', Buffer.from('RIFF'), {
      speakerText: '   ',
    });

    expect(form.get('speaker_text')).toBeNull();
    expect(form.get('backend')).toBe('fish-speech');
  });

  it('sends the line in its original language as source_text', () => {
    const form = buildSynthesisForm('Тут роботи.', Buffer.from('RIFF'), {
      speakerText: 'Hello there.',
      sourceText: '  Robots about. ',
    });

    expect(form.get('source_text')).toBe('Robots about.');
    // The reference transcript is another field and stays as it was.
    expect(form.get('speaker_text')).toBe('Hello there.');
  });

  it('omits source_text when there is no original to send', () => {
    expect(buildSynthesisForm('Привіт.', Buffer.from('RIFF')).get('source_text')).toBeNull();
    expect(
      buildSynthesisForm('Привіт.', Buffer.from('RIFF'), { sourceText: ' ' }).get('source_text'),
    ).toBeNull();
    expect(
      buildSynthesisForm('Привіт.', Buffer.from('RIFF'), { sourceText: null }).get('source_text'),
    ).toBeNull();
  });

  it('includes default match flags', () => {
    const form = buildSynthesisForm('Привіт.', Buffer.from('RIFF'));

    expect(form.get('match_loudness')).toBe('true');
    expect(form.get('match_timing')).toBe('true');
    expect(form.get('temperature')).toBeNull();
    expect(form.get('repetition_penalty')).toBeNull();
    expect(form.get('top_p')).toBeNull();
  });

  it('appends several speaker clips in order', () => {
    const form = buildSynthesisForm('Привіт.', [
      { wav: Buffer.from('RIFF-a'), speakerText: 'Short line.' },
      { wav: Buffer.from('RIFF-b'), speakerText: 'Speaker default.' },
    ]);

    const wavs = form.getAll('speaker_wav');
    expect(wavs).toHaveLength(2);
    expect(form.get('speaker_text')).toBeNull();
    expect(form.getAll('speaker_texts')).toEqual(['Short line.', 'Speaker default.']);
  });

  it("never lends one clip's transcript to another: clips without one are dropped", () => {
    const form = buildSynthesisForm('Привіт.', [
      { wav: Buffer.from('RIFF-a'), speakerText: 'Short line.' },
      { wav: Buffer.from('RIFF-b') },
      { wav: Buffer.from('RIFF-c'), speakerText: '   ' },
    ]);

    expect(form.getAll('speaker_wav')).toHaveLength(1);
    expect(form.get('speaker_text')).toBe('Short line.');
    expect(form.getAll('speaker_texts')).toEqual([]);
  });

  it('sends the first clip alone, without a transcript, when no clip has one', () => {
    const form = buildSynthesisForm('Привіт.', [
      { wav: Buffer.from('RIFF-a') },
      { wav: Buffer.from('RIFF-b') },
    ]);

    expect(form.getAll('speaker_wav')).toHaveLength(1);
    expect(form.get('speaker_text')).toBeNull();
    expect(form.getAll('speaker_texts')).toEqual([]);
  });

  it('applies synthesis overrides', () => {
    const form = buildSynthesisForm('Привіт.', Buffer.from('RIFF'), {
      synthesis: {
        matchLoudness: false,
        matchTiming: false,
      },
    });

    expect(form.get('match_loudness')).toBe('false');
    expect(form.get('match_timing')).toBe('false');
  });
});

describe('readSynthWarning', () => {
  it('reads the Fish Speech warning header', () => {
    const headers = new Headers({
      [TTS_SYNTH_WARNING_HEADER]: 'silence after 3 attempts (0.00s active speech)',
    });
    expect(readSynthWarning(headers)).toBe('silence after 3 attempts (0.00s active speech)');
  });

  it('is empty when the take is clean', () => {
    expect(readSynthWarning(new Headers())).toBe('');
  });
});

describe('readVoiceSimilarity', () => {
  it('reads the Fish Speech cosine header', () => {
    const headers = new Headers({ [TTS_VOICE_SIMILARITY_HEADER]: '0.412' });
    expect(readVoiceSimilarity(headers)).toBe(0.412);
  });

  it('is null when the host omitted the header', () => {
    expect(readVoiceSimilarity(new Headers())).toBeNull();
  });
});
