/**
 * Runs the real lib.js and content.js against a fake page, chrome and fetch.
 */

const fs = require('fs');
const path = require('path');
const { createWindow } = require('./helpers/fake-dom.js');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const LIB = read('lib.js');
const CONTENT = read('content.js');
const HOUR = 60 * 60 * 1000;

const json = (body) => ({ ok: true, json: async () => body });
const line = (text, cls = 'line') => `<div data-testid="lyrics-line" class="${cls}">${text}</div>`;
const panel = (...lines) => `<div class="lyrics-box">${lines.join('')}</div>`;

// Translates "x" from es to en as "x[es>en]". Has no dictionary entries.
function defaultFetch(url) {
  if (url.hostname === 'api.mymemory.translated.net') {
    const langs = url.searchParams.get('langpair').replace('|', '>');
    return json({ responseStatus: 200, responseData: { translatedText: `${url.searchParams.get('q')}[${langs}]` } });
  }
  if (url.hostname === 'translate.googleapis.com') return json([[[`google:${url.searchParams.get('q')}`]]]);
  if (url.hostname === 'api.urbandictionary.com') return json({ list: [] });
  return { ok: false, json: async () => ({}) };
}

function loadPage({ url = '/', html = '', store = {}, fetch = defaultFetch, storageDelay = 0 }) {
  const window = createWindow(url, html);
  const { document } = window;
  const requests = [];
  const scrolled = [];
  const storageListeners = [];
  const messageListeners = [];
  window.Element.prototype.scrollIntoView = function () { scrolled.push(this); };

  const chrome = {
    storage: {
      local: {
        get(keys, cb) {
          setTimeout(() => cb(Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]]))), storageDelay);
        },
        set(items) {
          const changes = {};
          Object.entries(items).forEach(([key, value]) => {
            store[key] = JSON.parse(JSON.stringify(value));
            changes[key] = { newValue: store[key] };
          });
          storageListeners.forEach((cb) => cb(changes, 'local'));
        },
      },
      onChanged: { addListener: (cb) => storageListeners.push(cb) },
    },
    runtime: { onMessage: { addListener: (cb) => messageListeners.push(cb) } },
  };

  const globals = {
    window,
    document,
    chrome,
    // An isolated world: the page's own history calls never reach the script's copy.
    history: { pushState() {}, replaceState() {} },
    fetch: async (target) => {
      const parsed = new URL(target);
      requests.push(parsed);
      return fetch(parsed);
    },
    Node: window.Node,
    NodeFilter: window.NodeFilter,
    MutationObserver: window.MutationObserver,
    requestAnimationFrame: (cb) => setTimeout(cb, 16),
    requestIdleCallback: undefined,
  };
  new Function('window', 'module', LIB)(window, undefined);
  new Function(...Object.keys(globals), CONTENT)(...Object.values(globals));

  const texts = (selector) => Array.from(document.querySelectorAll(selector)).map((el) => el.textContent);
  return {
    document,
    store,
    requests,
    scrolled,
    texts,
    translations: () => texts('.lls-translation'),
    set: (items) => chrome.storage.local.set(items),
    send: (msg) => messageListeners.forEach((cb) => cb(msg)),
    navigate: (to) => window.history.pushState({}, '', to),
    add: (markup, parent = document.body) => {
      const holder = document.createElement('div');
      holder.innerHTML = markup;
      parent.appendChild(holder);
    },
    clickWord: async () => {
      document.querySelector('.lls-word').click();
      await wait(200);
    },
  };
}

const wait = (ms) => jest.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('translating lines', () => {
  test('adds a translation under each lyric line and keeps the words', async () => {
    const page = loadPage({ html: panel(line('Hola mi amor'), line('Qué rico')) });
    await wait(500);
    expect(page.translations()).toEqual(['Hola mi amor[es>en]', 'Qué rico[es>en]']);
    expect(page.texts('.lls-word')).toEqual(['Hola', 'mi', 'amor', 'Qué', 'rico']);
  });

  test('asks once for a line that repeats', async () => {
    const page = loadPage({ html: panel(line('Coro la la'), line('Hola mi amor'), line('Coro la la')) });
    await wait(500);
    expect(page.translations()).toEqual(['Coro la la[es>en]', 'Hola mi amor[es>en]', 'Coro la la[es>en]']);
    expect(page.requests).toHaveLength(2);
  });

  test.each(['Привет мой друг', 'मेरा दिल', '사랑해요', 'Despacito'])('translates the lyric line %s', async (text) => {
    const page = loadPage({ html: panel(line(text)) });
    await wait(500);
    expect(page.translations()).toEqual([`${text}[es>en]`]);
  });

  test('without lyric line elements, skips one-word labels and encoded text', async () => {
    const words = ['Home', 'Главная', 'ホーム', 'eyJlbmFi', 'Hola mi amor', 'Привет мой друг'];
    const page = loadPage({ url: '/lyrics', html: `<main>${words.map((w) => `<div>${w}</div>`).join('')}</main>` });
    await wait(500);
    expect(page.translations()).toEqual(['Hola mi amor[es>en]', 'Привет мой друг[es>en]']);
  });

  test('ignores page text that is not in a lyrics area', async () => {
    const page = loadPage({ html: '<div>Hola mi amor</div>' });
    await wait(5000);
    expect(page.translations()).toEqual([]);
  });

  test('uses the saved settings on the first pass, even when storage is slow', async () => {
    const store = { lls_from_lang: 'fr', lls_to_lang: 'de' };
    const page = loadPage({ html: panel(line('Mon amour')), store, storageDelay: 200 });
    await wait(1000);
    expect(page.translations()).toEqual(['Mon amour[fr>de]']);
  });
});

describe('translation providers', () => {
  const failing = {
    'throws': () => { throw new Error('offline'); },
    'returns a non-JSON page': () => ({ ok: true, json: async () => JSON.parse('<html>') }),
    'reports a quota error': () => json({ responseStatus: 429 }),
  };
  test.each(Object.keys(failing))('falls back to Google when MyMemory %s', async (name) => {
    const fetch = (url) => (url.hostname.includes('mymemory') ? failing[name]() : defaultFetch(url));
    const page = loadPage({ html: panel(line('Hola mi amor')), fetch });
    await wait(500);
    expect(page.translations()).toEqual(['google:Hola mi amor']);
  });

  test('clears the placeholder and still opens the popup when every service is down', async () => {
    const page = loadPage({ html: panel(line('Hola mi amor')), fetch: () => { throw new Error('offline'); } });
    await wait(500);
    expect(page.translations()).toEqual(['']);
    await page.clickWord();
    expect(page.texts('.lls-no-result')).toEqual(['No definition found']);
  });
});

describe('translation cache', () => {
  test('reuses a stored entry in the existing format', async () => {
    const store = { lls_translation_cache: { 'es|en|Hola mi amor': { text: 'stored', time: Date.now() - HOUR } } };
    const page = loadPage({ html: panel(line('Hola mi amor')), store });
    await wait(500);
    expect(page.translations()).toEqual(['stored']);
    expect(page.requests).toEqual([]);
  });

  test('drops expired entries and keeps fresh ones when it saves', async () => {
    const store = {
      lls_translation_cache: {
        'es|en|viejo': { text: 'old', time: Date.now() - 25 * HOUR },
        'es|en|nuevo': { text: 'new', time: Date.now() - HOUR },
      },
    };
    const page = loadPage({ html: panel(line('Hola mi amor')), store });
    await wait(500);
    expect(Object.keys(page.store.lls_translation_cache)).toEqual(['es|en|nuevo', 'es|en|Hola mi amor']);
  });

  test('stops growing at 2000 entries', async () => {
    const cache = {};
    for (let i = 0; i < 2100; i++) cache[`es|en|linea ${i}`] = { text: 'x', time: Date.now() - HOUR };
    const page = loadPage({ html: panel(line('Hola mi amor')), store: { lls_translation_cache: cache } });
    await wait(500);
    expect(Object.keys(page.store.lls_translation_cache)).toHaveLength(2000);
    expect(page.store.lls_translation_cache).toHaveProperty(['es|en|Hola mi amor']);
  });
});

describe('Spotify changing the page', () => {
  test('translates lines added right after a pass', async () => {
    const page = loadPage({ html: panel(line('Hola mi amor')) });
    await wait(7000);
    page.add(line('Dame un beso'));
    await wait(500);
    page.add(line('Otra vez más'));
    await wait(3500);
    expect(page.translations()).toEqual(['Hola mi amor[es>en]', 'Dame un beso[es>en]', 'Otra vez más[es>en]']);
  });

  test('restores translations when the lines are re-rendered', async () => {
    const page = loadPage({ html: panel(line('Hola mi amor')) });
    await wait(4000);
    page.document.querySelector('.lyrics-box').innerHTML = line('Hola mi amor');
    await wait(3500);
    expect(page.translations()).toEqual(['Hola mi amor[es>en]']);
  });

  test('rechecks after in-app navigation to the lyrics page, and stops after leaving', async () => {
    const page = loadPage({ html: '<main></main>' });
    await wait(10000);
    page.navigate('/lyrics');
    const main = page.document.querySelector('main');
    page.add('<div>Hola mi amor</div>', main);
    await wait(4000);
    expect(page.translations()).toEqual([]);
    await wait(4000);
    expect(page.translations()).toEqual(['Hola mi amor[es>en]']);

    page.navigate('/album');
    page.add('<div>Dame un beso</div>', main);
    await wait(4000);
    expect(jest.getTimerCount()).toBe(0);
  });

  test('does not translate the old page while the lyrics load, or other text once lines were seen', async () => {
    const page = loadPage({ html: '<main><div>Made for you</div></main>' });
    await wait(10000);
    page.navigate('/lyrics');
    const main = page.document.querySelector('main');
    page.add('<div>Good evening</div>', main);
    await wait(3500);
    main.innerHTML = line('Hola mi amor');
    await wait(3500);
    main.innerHTML = '<div>No lyrics here</div>';
    await wait(10000);
    expect(page.requests.map((r) => r.searchParams.get('q'))).toEqual(['Hola mi amor']);
  });

  test('scrolls to the active line only when it changes', async () => {
    const lines = panel(line('Hola mi amor', 'line active'), line('Qué rico'), line('Dame más'));
    const page = loadPage({ url: '/lyrics', html: lines });
    await wait(10000);
    const [first, second] = page.document.querySelectorAll('.line');
    expect(page.scrolled.map((el) => el === first)).toEqual([true]);
    first.classList.remove('active');
    second.classList.add('active');
    await wait(10000);
    expect(page.scrolled.map((el) => el === second)).toEqual([false, true]);
  });
});

describe('settings changes', () => {
  test.each([
    ['storage', (page, on) => page.set({ lls_enabled: on })],
    ['popup message', (page, on) => { page.store.lls_enabled = on; page.send({ llsEnabled: on }); }],
  ])('turning off and on by %s removes and restores translations', async (_name, toggle) => {
    const page = loadPage({ html: panel(line('Hola mi amor')) });
    await wait(5000);
    toggle(page, false);
    expect(page.translations()).toEqual([]);
    expect(page.texts('.lls-word')).toEqual([]);
    expect(page.texts('.line')).toEqual(['Hola mi amor']);
    await wait(10000);
    expect(page.translations()).toEqual([]);
    toggle(page, true);
    await wait(3000);
    expect(page.translations()).toEqual(['Hola mi amor[es>en]']);
  });

  test('changing a language retranslates lines already on screen', async () => {
    const page = loadPage({ html: panel(line('Hola mi amor')) });
    await wait(5000);
    page.set({ lls_to_lang: 'fr' });
    await wait(3000);
    expect(page.translations()).toEqual(['Hola mi amor[es>fr]']);
    page.set({ lls_from_lang: 'pt' });
    await wait(3000);
    expect(page.translations()).toEqual(['Hola mi amor[pt>fr]']);
  });

  test('language changes and turning off reach lines whose classes Spotify rewrote', async () => {
    const page = loadPage({ html: panel(line('Hola mi amor'), line('Qué rico')) });
    await wait(5000);
    page.document.querySelector('.line').className = 'line active';
    page.set({ lls_to_lang: 'fr' });
    await wait(3000);
    expect(page.translations()).toEqual(['Hola mi amor[es>fr]', 'Qué rico[es>fr]']);
    page.document.querySelector('.line').className = 'line';
    page.set({ lls_enabled: false });
    expect(page.translations()).toEqual([]);
  });

  test('changing a language while off adds nothing', async () => {
    const page = loadPage({ html: panel(line('Hola mi amor')), store: { lls_enabled: false } });
    await wait(5000);
    page.set({ lls_to_lang: 'fr' });
    await wait(5000);
    expect(page.translations()).toEqual([]);
  });
});

describe('clicking a word', () => {
  test.each([
    ['garçon,', 'garçon'],
    ['Straße!', 'Straße'],
    ['«привет»', 'привет'],
    ['दिल।', 'दिल'],
  ])('%s is looked up and saved as %s', async (shown, word) => {
    const page = loadPage({ html: panel(line(`${shown} la la`)) });
    await wait(500);
    await page.clickWord();
    expect(page.texts('.lls-word-header')).toEqual([word]);
    page.document.querySelector('.lls-save-btn').click();
    expect(page.store.lls_saved_vocab).toEqual([{ word, translation: `${word}[es>en]` }]);
  });

  test('saved words are marked, with punctuation or capitals, from old and new vocab formats', async () => {
    const store = { lls_saved_vocab: ['corazón', { word: 'Beso', translation: 'kiss' }] };
    const page = loadPage({ html: panel(line('¡Corazón, dame un beso!')), store });
    await wait(500);
    expect(page.texts('.lls-word.lls-saved')).toEqual(['¡Corazón,', 'beso!']);
  });

  test('saving keeps the words already stored in the old format', async () => {
    const page = loadPage({ html: panel(line('Hola mi amor')), store: { lls_saved_vocab: ['corazón'] } });
    await wait(500);
    await page.clickWord();
    page.document.querySelector('.lls-save-btn').click();
    expect(page.store.lls_saved_vocab).toEqual([
      { word: 'corazón', translation: null },
      { word: 'Hola', translation: 'Hola[es>en]' },
    ]);
  });

  test.each([
    ['es', 'en', 'Hola[es>en]'],
    ['en', 'es', 'Hola'],
    ['es', 'fr', 'Hola[es>en]'],
    ['auto', 'hi', 'Hola[auto>en]'],
  ])('from %s to %s looks up the English word %s', async (from, to, expected) => {
    const page = loadPage({ html: panel(line('Hola mi amor')), store: { lls_from_lang: from, lls_to_lang: to } });
    await wait(500);
    await page.clickWord();
    const lookups = page.requests.filter((r) => r.hostname === 'api.dictionaryapi.dev');
    expect(lookups.map((r) => decodeURIComponent(r.pathname))).toEqual([`/api/v2/entries/en/${expected}`]);
    expect(page.texts('.lls-translation-text')).toEqual([`→ Hola[${from}>${to}]`]);
  });
});
