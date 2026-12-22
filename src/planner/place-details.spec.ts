import { parsePlaceAsk, toGooglePlace, toGuide, unknownPlace } from './place-details.js';

describe('place details', () => {
  it('keeps every review in the order Google gives, with who wrote it', () => {
    const place = toGooglePlace({
      id: 'abc',
      displayName: { text: 'Wat Pho' },
      rating: 4.7,
      userRatingCount: 39025,
      priceLevel: 'PRICE_LEVEL_MODERATE',
      regularOpeningHours: { weekdayDescriptions: ['Monday: 8:00 AM – 7:30 PM'] },
      websiteUri: 'javascript:alert(1)',
      reviews: [
        { rating: 1, text: { text: 'Too crowded' }, authorAttribution: { displayName: 'A', uri: '//maps.google.com/a' }, relativePublishTimeDescription: 'a week ago', googleMapsUri: 'https://maps.google.com/r1' },
        { rating: 5, text: { text: 'No name on this one' } },
        { rating: 5, authorAttribution: { displayName: 'B' } },
      ],
    });
    expect(place).toMatchObject({ rating: 4.7, price: 2, website: '', hours: ['Monday: 8:00 AM – 7:30 PM'] });
    expect(place.reviews.map((row) => [row.by, row.rating, row.byUrl])).toEqual([['A', 1, 'https://maps.google.com/a'], ['B', 5, '']]);
  });

  it('says nothing about a place the AI is not sure of', () => {
    expect(toGuide({ known: false, about: 'It sounds like a shrine', crowd: 'busy' })).toEqual(unknownPlace);
    expect(toGuide(null)).toEqual(unknownPlace);
    expect(toGuide({ known: true, about: 'A temple.', expect: ['Heat', 7, ''], crowd: 'packed', best: 'Early', takes: '2 hours', tips: 'none' })).toMatchObject({ about: 'A temple.', expect: ['Heat'], crowd: '', tips: [] });
  });

  it('refuses a place id that could change the address we call', () => {
    expect(() => parsePlaceAsk({ name: 'X', placeId: '../photos' })).toThrow('not valid');
    expect(() => parsePlaceAsk({})).toThrow('Pick a place');
    expect(parsePlaceAsk({ name: 'X', kind: 'Flight' }).kind).toBe('Sight');
  });
});
