import {
  deliveryMarkerOf,
  stripDeliveryMarker,
  translationWithoutDeliveryMarker,
} from '../deliveryMarker';

describe('deliveryMarkerOf', () => {
  it('reads the marker the writers put in the line', () => {
    expect(deliveryMarkerOf('Stay. (whispered)')).toBe('whisper');
    expect(deliveryMarkerOf("Let's go. (Whispered)")).toBe('whisper');
    expect(deliveryMarkerOf('Attack! (shouting)')).toBe('shout');
    expect(deliveryMarkerOf('Fetch it! (shouted)')).toBe('shout');
    expect(deliveryMarkerOf('Go look, boy! (Shouting)')).toBe('shout');
  });

  it('does not take a word of the line for a marker', () => {
    expect(deliveryMarkerOf('He whispered something.')).toBeNull();
    expect(deliveryMarkerOf('Stop shouting!')).toBeNull();
    expect(deliveryMarkerOf('(Ivy whispers evil thoughts)..')).toBeNull();
    expect(deliveryMarkerOf('Wait (for me).')).toBeNull();
    expect(deliveryMarkerOf(null)).toBeNull();
  });
});

describe('stripDeliveryMarker', () => {
  it('takes the marker out and leaves the words', () => {
    expect(stripDeliveryMarker('Stay. (whispered)')).toBe('Stay.');
    expect(stripDeliveryMarker('Stay, boy!  (shouted)')).toBe('Stay, boy!');
    expect(stripDeliveryMarker('Wait (for me).')).toBe('Wait (for me).');
  });
});

describe('translationWithoutDeliveryMarker', () => {
  it('drops the parenthesis that stands for the marker, wherever the translator put it', () => {
    expect(translationWithoutDeliveryMarker('Stay. (whispered)', 'Залишайся. (шепіт)')).toBe(
      'Залишайся.',
    );
    expect(translationWithoutDeliveryMarker("Let's go. (Whispered)", '(Шепіт) Ходімо.')).toBe(
      'Ходімо.',
    );
    expect(translationWithoutDeliveryMarker('Attack! (shouting)', 'В атаку! (кричить)')).toBe(
      'В атаку!',
    );
    expect(translationWithoutDeliveryMarker('Here, boy! (shouting)', '(Крик) Сюди, хлопче!')).toBe(
      'Сюди, хлопче!',
    );
  });

  it('leaves a translation that kept no marker as it is', () => {
    expect(
      translationWithoutDeliveryMarker('Bring it here, boy. (whispered)', 'Неси це сюди, хлопче.'),
    ).toBe('Неси це сюди, хлопче.');
  });

  it('touches nothing when the source line has no marker', () => {
    expect(translationWithoutDeliveryMarker('Wait (for me).', 'Чекай (на мене).')).toBe(
      'Чекай (на мене).',
    );
    expect(translationWithoutDeliveryMarker(null, '(шепіт) Тихо.')).toBe('(шепіт) Тихо.');
  });
});
