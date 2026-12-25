const VOCAB_KEY = 'lls_saved_vocab';
const FROM_LANG_KEY = 'lls_from_lang';
const TO_LANG_KEY = 'lls_to_lang';
const ENABLED_KEY = 'lls_enabled';

const LANG_LABELS = {
  auto: 'Auto-detect', en: 'English', es: 'Spanish', fr: 'French', pt: 'Portuguese',
  it: 'Italian', de: 'German', ru: 'Russian', hi: 'Hindi', ta: 'Tamil', te: 'Telugu',
  bn: 'Bengali', mr: 'Marathi', ur: 'Urdu', gu: 'Gujarati', kn: 'Kannada',
  ml: 'Malayalam', pa: 'Punjabi', ja: 'Japanese', ko: 'Korean', zh: 'Chinese',
};

function escapeHtml(s) {
  const div = document.createElement('div');
  div.textContent = s;
  return div.innerHTML;
}

function saveSetting(key, value) {
  chrome.storage.local.set({ [key]: value });
}

function initCustomSelect(containerId, storageKey) {
  const container = document.getElementById(containerId);
  const trigger = container.querySelector('.custom-select-trigger');
  const valueEl = container.querySelector('.custom-select-value');
  const menu = container.querySelector('.custom-select-menu');

  function setValue(val, label) {
    valueEl.textContent = label || LANG_LABELS[val] || val;
    trigger.dataset.value = val;
    saveSetting(storageKey, val);
  }

  const options = [...menu.querySelectorAll('button[data-value]')];
  options.forEach((btn) => {
    btn.setAttribute('role', 'option');
    btn.tabIndex = -1;
  });
  menu.querySelectorAll('.custom-select-group').forEach((group) => {
    const label = group.querySelector('.custom-select-group-label');
    group.setAttribute('role', 'group');
    if (label) {
      group.setAttribute('aria-label', label.textContent);
      label.setAttribute('aria-hidden', 'true');
    }
  });

  function open() {
    const selected = options.find((btn) => btn.dataset.value === trigger.dataset.value) || options[0];
    options.forEach((btn) => btn.setAttribute('aria-selected', btn === selected));
    menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    selected.focus();
  }

  function close() {
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
  }

  trigger.addEventListener('click', () => {
    if (menu.hidden) open();
    else close();
  });

  trigger.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      open();
    }
  });

  options.forEach((btn) => {
    btn.addEventListener('click', () => {
      setValue(btn.dataset.value, btn.textContent.trim());
      close();
      trigger.focus();
    });
  });

  container.addEventListener('keydown', (e) => {
    if (menu.hidden) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      trigger.focus();
      return;
    }
    if (e.key === 'Tab') {
      close();
      trigger.focus();
      return;
    }
    const i = options.indexOf(document.activeElement);
    const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: options.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    options[Math.max(0, Math.min(next, options.length - 1))].focus();
  });

  container.addEventListener('focusout', (e) => {
    if (!container.contains(e.relatedTarget)) close();
  });
}

function loadSettings() {
  chrome.storage.local.get([FROM_LANG_KEY, TO_LANG_KEY, ENABLED_KEY], (r) => {
    const fromLang = r[FROM_LANG_KEY] || 'es';
    const toLang = r[TO_LANG_KEY] || 'en';

    const fromVal = document.querySelector('#from-lang-dropdown .custom-select-trigger');
    const toVal = document.querySelector('#to-lang-dropdown .custom-select-trigger');
    if (fromVal) {
      fromVal.querySelector('.custom-select-value').textContent = LANG_LABELS[fromLang] || fromLang;
      fromVal.dataset.value = fromLang;
    }
    if (toVal) {
      toVal.querySelector('.custom-select-value').textContent = LANG_LABELS[toLang] || toLang;
      toVal.dataset.value = toLang;
    }

    const toggle = document.getElementById('enable-toggle');
    if (toggle) toggle.checked = r[ENABLED_KEY] !== false;
  });
}

function setupEnableToggle() {
  const toggle = document.getElementById('enable-toggle');
  if (!toggle) return;
  toggle.addEventListener('change', (e) => {
    const enabled = e.target.checked;
    chrome.storage.local.set({ [ENABLED_KEY]: enabled });
    chrome.tabs.query({ url: 'https://open.spotify.com/*' }, (tabs) => {
      tabs.forEach((tab) => {
        chrome.tabs.sendMessage(tab.id, { llsEnabled: enabled }).catch(() => {});
      });
    });
  });
}

function normalizeVocab(v) {
  if (!Array.isArray(v)) return [];
  return v.map((item) =>
    typeof item === 'string' ? { word: item, translation: null } : { word: item.word || '', translation: item.translation ?? null }
  ).filter((item) => item.word);
}

function loadVocab() {
  chrome.storage.local.get([VOCAB_KEY], (result) => {
    const vocab = normalizeVocab(result[VOCAB_KEY] || []);
    const list = document.getElementById('vocab-list');

    if (vocab.length === 0) {
      list.innerHTML = '<div class="empty-state">No words saved yet. Click words in Spotify lyrics to add them.</div>';
      return;
    }

    list.innerHTML = vocab
      .sort((a, b) => a.word.localeCompare(b.word))
      .map(
        (item) => `
        <div class="vocab-item" data-word="${escapeHtml(item.word)}">
          <div class="vocab-item-text">
            <span class="vocab-word">${escapeHtml(item.word)}</span>
            ${item.translation ? `<span class="vocab-translation">→ ${escapeHtml(item.translation)}</span>` : ''}
          </div>
          <button class="vocab-remove" type="button" title="Remove">×</button>
        </div>
      `
      )
      .join('');

    list.querySelectorAll('.vocab-remove').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const word = btn.closest('.vocab-item').dataset.word;
        const updated = vocab.filter((item) => item.word !== word);
        chrome.storage.local.set({ [VOCAB_KEY]: updated });
        loadVocab();
      });
    });
  });
}

document.getElementById('clear-vocab').addEventListener('click', (e) => {
  e.stopPropagation();
  chrome.storage.local.set({ [VOCAB_KEY]: [] });
  loadVocab();
});

function escapeCsvField(s) {
  const str = String(s ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

function exportVocabQuizletCsv(vocab) {
  const header = 'term,definition\n';
  if (vocab.length === 0) return header;
  const normalized = normalizeVocab(vocab);
  const rows = normalized
    .sort((a, b) => a.word.localeCompare(b.word))
    .map((item) => `${escapeCsvField(item.word)},${escapeCsvField(item.translation || '')}`)
    .join('\n');
  return header + rows;
}

document.getElementById('export-vocab').addEventListener('click', async (e) => {
  e.stopPropagation();
  const result = await chrome.storage.local.get([VOCAB_KEY]);
  const vocab = normalizeVocab(result[VOCAB_KEY] || []);
  if (vocab.length === 0) {
    alert('No vocabulary to export. Save words from Spotify lyrics first.');
    return;
  }
  const csv = exportVocabQuizletCsv(vocab);
  try {
    await navigator.clipboard.writeText(csv);
    const btn = e.target;
    const orig = btn.textContent;
    btn.textContent = 'Copied!';
    setTimeout(() => { btn.textContent = orig; }, 1500);
  } catch {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lyrics-learn-vocab-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
});

initCustomSelect('from-lang-dropdown', FROM_LANG_KEY);
initCustomSelect('to-lang-dropdown', TO_LANG_KEY);
setupEnableToggle();
loadSettings();
loadVocab();
