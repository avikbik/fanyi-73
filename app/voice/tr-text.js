/* Tidy-up for translations in Fānyì 73, used by the translation worker and tested in Node.
   Chinese output gets Chinese punctuation (，。？！：；“”（）) and no stray spaces between sentences;
   English output starts each sentence with a capital letter. */
(function (root) {
  'use strict';
  const H = '\\u3400-\\u9fff\\uf900-\\ufaff';
  const HAN = new RegExp(`[${H}]`);
  // A Chinese character, Chinese punctuation or a closing Chinese quote/bracket.
  const ZH = `[${H}，。？！：；、“”‘’（）《》…—]`;
  const WIDE = { ',': '，', '?': '？', '!': '！', ':': '：', ';': '；' };

  function fixZh(text) {
    let t = String(text || '').replace(/\s+/g, ' ').trim();
    if (!HAN.test(t)) return t;
    // Half-width marks next to Chinese become full-width (but not inside numbers like 1,000 or 3:00).
    t = t.replace(new RegExp(`(?<=${ZH}|[”’)]) ?([,?!:;])(?!\\d)`, 'g'), (m, p) => WIDE[p]);
    t = t.replace(new RegExp(`([,?!:;]) ?(?=${ZH})`, 'g'), (m, p, i) => /\d/.test(t[i - 1] || '') && /\d/.test(t[i + m.length] || '') ? m : WIDE[p]);
    // A full stop after Chinese becomes 。 (not in numbers or English abbreviations).
    t = t.replace(new RegExp(`(?<=${ZH}) ?\\.(?!\\d)`, 'g'), '。');
    // Straight quotes around Chinese become “ ”.
    t = t.replace(new RegExp(`"([^"]*${ZH}[^"]*)"`, 'g'), '“$1”');
    // A stray straight quote left over next to Chinese (the translator sometimes closes with ").
    t = t.replace(new RegExp(`(?<=[。？！])\\s*"`, 'g'), '”');
    // Brackets that hold or touch Chinese become full-width.
    t = t.replace(new RegExp(`\\(([^()]*${ZH}[^()]*)\\)`, 'g'), '（$1）');
    t = t.replace(new RegExp(`(?<=${ZH}) ?\\(([^()]*)\\)`, 'g'), '（$1）');
    // No spaces between Chinese characters or around Chinese punctuation (keep them between English words).
    t = t.replace(new RegExp(`(?<=${ZH}) +(?=${ZH})`, 'g'), '');
    t = t.replace(/ *([，。？！：；、”）》]) */g, '$1').replace(/ *([“（《]) */g, (m, p, i) => (i && /[A-Za-z0-9]/.test(t[i - 1]) ? ' ' : '') + p);
    // The same mark twice (。。 or ，。) is cut to the last one.
    t = t.replace(/[，、](?=[。？！])/g, '').replace(/([。？！，])\1+/g, '$1');
    return t;
  }

  function fixEn(text) {
    let t = String(text || '').replace(/\s+/g, ' ').trim();
    if (!t) return t;
    t = t.replace(/ ([,.?!:;])/g, '$1');
    // Capital letter at the start and after . ? ! (not after abbreviations like "e.g." or numbers like "3.5").
    t = t.charAt(0).toUpperCase() + t.slice(1);
    t = t.replace(/([^.][?!.]["”’)]?\s+)([a-z])/g, (m, a, b, i, all) => /\b(e\.g|i\.e|etc|vs|Mr|Mrs|Ms|Dr|St)\.\s+$/i.test(all.slice(Math.max(0, i - 6), i + a.length)) ? m : a + b.toUpperCase());
    return t;
  }

  /** Hindi: one space between words, no space before । ? ! , and a full stop after Hindi becomes the danda ।. */
  function fixHi(text) {
    let t = String(text || '').replace(/\s+/g, ' ').trim();
    if (!t) return t;
    t = t.replace(/ ([,?!:;।])/g, '$1').replace(/(?<=[\u0900-\u097f]) ?\.(?!\d)/g, '।').replace(/।{2,}/g, '।');
    return t;
  }

  /** Tidy a translation for its target language: dir is 'zh-en', 'en-zh', 'en-hi', 'hi-en', 'zh-hi' or 'hi-zh'. */
  function fix(text, dir) { const to = String(dir).slice(-2); return to === 'zh' ? fixZh(text) : to === 'hi' ? fixHi(text) : fixEn(text); }

  const api = { fixZh, fixEn, fixHi, fix };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.TrText = api;
})(typeof self !== 'undefined' ? self : this);
