/**
 * Lyrics Learn Spanish - Testable core logic
 * Extracted for unit testing
 */

function looksLikeLyrics(text) {
  if (!text || text.length > 200) return false;
  const t = text.trim();
  if (!t) return false;
  if (t.length < 2) return false;
  if (/^[A-Za-z0-9+/=]+$/.test(t) && /[0-9+/=]/.test(t)) return false;
  if (/^[0-9a-fA-F]+$/.test(t) && t.length > 8) return false;
  if (t.startsWith('{') || t.startsWith('[') || t.includes('"')) return false;
  return /\p{L}/u.test(t);
}

function isTranslationCacheValid(cached, maxAgeMs) {
  return !!(cached && Date.now() - cached.time < maxAgeMs);
}

function getTranslationCacheKey(fromLang, toLang, text) {
  return `${fromLang}|${toLang}|${text}`;
}

function pruneTranslationCache(cache, maxAgeMs, maxEntries) {
  const fresh = Object.entries(cache).filter(([, cached]) => isTranslationCacheValid(cached, maxAgeMs));
  if (fresh.length > maxEntries) {
    fresh.sort((a, b) => b[1].time - a[1].time);
    fresh.length = maxEntries;
  }
  return Object.fromEntries(fresh);
}

function normalizeWord(word) {
  return word.replace(/[^\p{L}\p{M}\p{N}]/gu, '');
}

if (typeof window !== 'undefined') {
  window.LLSlib = { looksLikeLyrics, isTranslationCacheValid, getTranslationCacheKey, pruneTranslationCache, normalizeWord };
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { looksLikeLyrics, isTranslationCacheValid, getTranslationCacheKey, pruneTranslationCache, normalizeWord };
}
