/**
 * Lyrics Learn Spanish - Bug Testing Suite
 */

const {
  looksLikeLyrics,
  isTranslationCacheValid,
  getTranslationCacheKey,
  pruneTranslationCache,
  normalizeWord,
} = require('../lib.js');

describe('looksLikeLyrics', () => {
  describe('should ACCEPT Spanish lyrics', () => {
    test('simple Spanish phrase', () => {
      expect(looksLikeLyrics('Si un día me voy')).toBe(true);
    });
    test('Spanish with accents', () => {
      expect(looksLikeLyrics('Ojalá que no te olvides de mí nunca')).toBe(true);
    });
    test('Spanish with ñ', () => {
      expect(looksLikeLyrics('Mañana')).toBe(true);
    });
    test('short phrase', () => {
      expect(looksLikeLyrics('Qué rico')).toBe(true);
    });
    test('question with ¿', () => {
      expect(looksLikeLyrics('¿Qué dice\'?')).toBe(true);
    });
  });

  describe('should ACCEPT other scripts and single words', () => {
    test.each(['Привет мой друг', 'मेरा दिल', '사랑해요', '愛してる', 'Despacito', 'Baby', 'Yeah'])('%s', (text) => {
      expect(looksLikeLyrics(text)).toBe(true);
    });
  });

  describe('should REJECT non-lyrics', () => {
    test('Base64 encoded string', () => {
      expect(looksLikeLyrics('eyJlbmFibGZpYjGVTaG93c3ls6dHJI1ZX0=')).toBe(false);
    });
    test('short Base64', () => {
      expect(looksLikeLyrics('e30=')).toBe(false);
    });
    test('hex string', () => {
      expect(looksLikeLyrics('deadbeefcafe')).toBe(false);
    });
    test('JSON object', () => {
      expect(looksLikeLyrics('{enable: true}')).toBe(false);
    });
    test('JSON array', () => {
      expect(looksLikeLyrics('[uno, dos]')).toBe(false);
    });
    test('text with double quotes', () => {
      expect(looksLikeLyrics('name: "lyrics"')).toBe(false);
    });
    test('text without letters', () => {
      expect(looksLikeLyrics('1, 2, 3...')).toBe(false);
    });
    test('empty string', () => {
      expect(looksLikeLyrics('')).toBe(false);
    });
    test('whitespace only', () => {
      expect(looksLikeLyrics('   ')).toBe(false);
    });
    test('single character', () => {
      expect(looksLikeLyrics('é')).toBe(false);
    });
    test('too long', () => {
      expect(looksLikeLyrics('la '.repeat(67) + 'la')).toBe(false);
    });
  });

  describe('edge cases', () => {
    test('English lyrics (for bilingual songs)', () => {
      expect(looksLikeLyrics('Baby, baby')).toBe(true);
    });
    test('mixed language', () => {
      expect(looksLikeLyrics('Tú, mi baby')).toBe(true);
    });
  });
});

describe('isTranslationCacheValid', () => {
  test('valid cache', () => {
    const cached = { text: 'hello', time: Date.now() - 1000 };
    expect(isTranslationCacheValid(cached, 24 * 60 * 60 * 1000)).toBe(true);
  });
  test('expired cache', () => {
    const cached = { text: 'hello', time: Date.now() - 25 * 60 * 60 * 1000 };
    expect(isTranslationCacheValid(cached, 24 * 60 * 60 * 1000)).toBe(false);
  });
  test('null cache', () => {
    expect(isTranslationCacheValid(null, 1000)).toBe(false);
  });
});

describe('getTranslationCacheKey', () => {
  test('generates consistent key', () => {
    expect(getTranslationCacheKey('es', 'en', 'Hola')).toBe('es|en|Hola');
  });
});

describe('pruneTranslationCache', () => {
  const entry = (age) => ({ text: 'x', time: Date.now() - age });
  test('drops expired and malformed entries', () => {
    const cache = { fresh: entry(10), old: entry(5000), broken: null, noTime: { text: 'x' } };
    expect(Object.keys(pruneTranslationCache(cache, 1000, 10))).toEqual(['fresh']);
  });
  test('keeps the newest entries when over the limit', () => {
    const cache = { a: entry(300), b: entry(100), c: entry(200) };
    expect(Object.keys(pruneTranslationCache(cache, 1000, 2)).sort()).toEqual(['b', 'c']);
  });
});

describe('normalizeWord', () => {
  test.each([
    ['corazón,', 'corazón'],
    ['¿Qué?', 'Qué'],
    ['garçon', 'garçon'],
    ['Straße!', 'Straße'],
    ['«привет»', 'привет'],
    ['हिंदी।', 'हिंदी'],
    ["l'amour", 'lamour'],
    ['...', ''],
  ])('%s becomes "%s"', (input, expected) => {
    expect(normalizeWord(input)).toBe(expected);
  });
});
