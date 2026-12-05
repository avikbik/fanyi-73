/* Pleco flashcard files for Fānyì 73.
   Pleco's text format: one card per line, "hanzi<TAB>pinyin<TAB>definition".
   A line starting with "//" begins a category; cards below it belong to it.
   Traditional characters may follow in brackets: 我们[我們]. Pinyin uses tone numbers (ni3hao3).
   Works in the browser (window.Pleco) and in Node tests (module.exports). */
(function factory(root) {
  'use strict';
  const MARKS = { a: 'āáǎà', e: 'ēéěè', i: 'īíǐì', o: 'ōóǒò', u: 'ūúǔù', ü: 'ǖǘǚǜ' };
  const UNMARK = {};
  for (const v in MARKS) [...MARKS[v]].forEach((c, i) => { UNMARK[c] = [v, i + 1]; UNMARK[c.toUpperCase()] = [v.toUpperCase(), i + 1]; });
  const HAN = /[\u3400-\u9fff\uf900-\ufaff]/;
  const VOW = 'aeiouüvāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ';
  // One pinyin syllable (with or without tone marks / numbers).
  const SYL = new RegExp(`(?:[zcs]h|[bpmfdtnlgkhjqxrzcsyw])?[${VOW}]+(?:ng(?![${VOW}])|n(?![${VOW}g])|r(?![${VOW}]))?[1-5]?`, 'gi');

  /** "nǐ hǎo" or "nǐ|hǎo" → "ni3hao3"; neutral tone has no number. */
  function toNumbers(p) {
    return String(p || '').replace(/\|/g, '').split(/\s+/).filter(Boolean).map(word =>
      word.replace(SYL, s => {
        if (/[1-5]$/.test(s)) return s;
        let tone = 0, out = '';
        for (const ch of s) { const m = UNMARK[ch]; if (m) { tone = m[1]; out += m[0]; } else out += ch; }
        out = out.replace(/ü/g, 'u:').replace(/Ü/g, 'U:');
        return tone ? out + tone : out;
      })).join('');
  }

  function markSyllable(s) {
    const m = s.match(/^(.*?)([1-5])$/);
    if (!m) return s.replace(/u:|v/g, 'ü').replace(/U:|V/g, 'Ü');
    let body = m[1].replace(/u:|v/g, 'ü').replace(/U:|V/g, 'Ü');
    const tone = +m[2];
    if (tone === 5) return body;
    const low = body.toLowerCase();
    let i = low.search(/[ae]/);
    if (i < 0) i = low.indexOf('ou');
    if (i < 0) { for (let k = low.length - 1; k >= 0; k--) if ('aeiouü'.includes(low[k])) { i = k; break; } }
    if (i < 0) return body;
    const v = low[i], mark = MARKS[v][tone - 1];
    return body.slice(0, i) + (body[i] === v ? mark : mark.toUpperCase()) + body.slice(i + 1);
  }

  /** "ni3hao3" or "ni3 hao3" → "nǐhǎo"; text that already has tone marks is returned as it is. */
  function toMarks(p) {
    const t = String(p || '').trim().replace(/u:/g, 'ü').replace(/U:/g, 'Ü');
    if (!/[1-5]/.test(t)) return t;
    return t.replace(SYL, markSyllable);
  }

  const clean = s => String(s == null ? '' : s).replace(/[\ue000-\uf8ff]/g, ' ').replace(/[\t\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim();

  /** cards: [hanzi, pinyin, english, ..., category, id]. Returns the text of a Pleco import file. */
  function exportDeck(deckName, cards) {
    const top = clean(deckName).replace(/\//g, '-') || 'Fanyi 73';
    const groups = new Map();
    for (const c of cards) {
      const cat = clean(c[6]).replace(/\//g, '-');
      if (!groups.has(cat)) groups.set(cat, []);
      groups.get(cat).push(c);
    }
    const lines = [];
    for (const [cat, cs] of groups) {
      lines.push('//' + top + (cat ? '/' + cat : ''));
      for (const c of cs) {
        const h = clean(c[0]);
        if (!h) continue;
        lines.push([h, toNumbers(clean(c[1])), clean(c[2])].join('\t'));
      }
    }
    return lines.join('\n') + '\n';
  }

  function csvRows(text) {
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += ch;
      } else if (ch === '"' && cell === '') q = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  const looksPinyin = s => !!s && !HAN.test(s) && (/[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/.test(s) || /^([a-zü:]+[1-5]\s*)+$/i.test(s.trim())) && s.split(/\s+/).length <= 10;

  function rowToEntry(cells, cat) {
    cells = cells.map(clean).filter(x => x !== '');
    const hi = cells.findIndex(x => HAN.test(x));
    if (hi < 0) return null;
    let h = cells[hi], trad = '';
    const br = h.match(/^([^\[\]]+)\[([^\[\]]+)\]$/);
    if (br && HAN.test(br[2])) { h = br[1].trim(); trad = br[2].trim(); }
    if (h.length > 30) return null;
    let p = '', e = [];
    for (const [i, x] of cells.entries()) {
      if (i === hi) continue;
      if (!p && looksPinyin(x)) p = toMarks(x);
      else e.push(x);
    }
    let en = e.join('; ');
    if (trad && trad !== h) en = en ? `${en} (traditional: ${trad})` : `(traditional: ${trad})`;
    return { h, p, e: en, c: cat || '' };
  }

  /** Reads a Pleco export, a Pleco import file, a tab-separated list or a CSV. Returns [{h,p,e,c}]. */
  function parseList(text, filename) {
    text = String(text || '').replace(/^\ufeff/, '');
    const csv = /\.csv$/i.test(filename || '') || (!text.includes('\t') && /,/.test(text) && !/^\/\//m.test(text));
    const out = [], seen = new Set();
    let cat = '';
    const rows = csv ? csvRows(text) : text.split(/\r?\n/).map(l => l.split('\t'));
    for (const cells of rows) {
      const first = (cells[0] || '').trim();
      if (!csv && first.startsWith('//')) { cat = first.slice(2).split('/').filter(Boolean).slice(-1)[0] || ''; continue; }
      const r = rowToEntry(cells, cat);
      if (r && !seen.has(r.h + '\u0000' + r.p)) { seen.add(r.h + '\u0000' + r.p); out.push(r); }
    }
    return out;
  }

  /** Word for a dictionary lookup: the characters only, with pattern dots and brackets removed. */
  const lookupWord = h => [...String(h || '')].filter(ch => HAN.test(ch)).join('');
  // On Android an intent link names the Pleco app directly, so Chrome can open it without asking which app to use.
  // launchFlags 0x10000000 (FLAG_ACTIVITY_NEW_TASK) opens Pleco as its own full app, not as a single-word screen on top
  // of Fānyì 73, so other words can be searched there too.
  const plecoURL = (h, android) => android
    ? 'intent://x-callback-url/s?q=' + encodeURIComponent(lookupWord(h)) + '#Intent;scheme=plecoapi;package=com.pleco.chinesesystem;launchFlags=0x10000000;end'
    : 'plecoapi://x-callback-url/s?q=' + encodeURIComponent(lookupWord(h));

  // src lets the downloadable offline copy of the app carry this helper inside its one file.
  const api = { toNumbers, toMarks, exportDeck, parseList, lookupWord, plecoURL, src: '(' + factory + ')(typeof self !== "undefined" ? self : this);' };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Pleco = api;
})(typeof self !== 'undefined' ? self : this);
