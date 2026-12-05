// Unit tests for vocabulary analysis (app/analyse.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const A = createRequire(import.meta.url)('../app/analyse.js');

const DICT = A.parseDict([
  '#CC-CEDICT test',
  '我\t\twǒ\tI; me',
  '想\t\txiǎng\tto think; to want',
  '学习\t學習\txué xí\tto learn; to study',
  '国际\t國際\tguó jì\tinternational',
  '关系\t關係\tguān xì\trelation',
  '冰淇淋\t\tbīng qí lín\tice cream',
  '冰\t\tbīng\tice',
].join('\n'));

test('dictionary lookup by simplified and traditional', () => {
  assert.equal(DICT.get('学习')[0].p, 'xué xí');
  assert.equal(DICT.get('學習')[0].s, '学习');
});

test('longest match first, punctuation and Latin text kept', () => {
  const toks = A.segment('我想学习国际关系。OK 冰淇淋', w => DICT.has(w));
  assert.deepEqual(toks.map(t => t.w), ['我', '想', '学习', '国际', '关系', '。OK ', '冰淇淋']);
});

test('deck words win over shorter dictionary words, and set the status', () => {
  const decks = { ir: { name: 'IR', cards: [['国际关系', 'guó|jì guān|xi', 'international relations', '', '', '', 'Diplomacy', 'ir1'], ['如果……，……', 'rú|guǒ', 'if', '', '', '', 'Pattern', 'p1']] },
    mine: { name: 'Mine', cards: [['学习', 'xuéxí', 'to study', '', '', '', '', 'm1'], ['我', 'wǒ', 'I', '', '', '', '', 'm2']] } };
  const idx = A.deckIndex(decks, { m1: 3, ir1: 1 });
  assert.ok(!idx.has('如果……，……'), 'pattern cards are not words');
  const r = A.analyse('我想学习国际关系，我想吃冰淇淋。', DICT, idx);
  const words = r.tokens.filter(t => t.han);
  assert.deepEqual(words.map(t => [t.w, t.status, t.p]), [
    ['我', 'learning', 'wǒ'], ['想', 'new', 'xiǎng'], ['学习', 'known', 'xuéxí'], ['国际关系', 'learning', 'guójì guānxi'],
    ['我', 'learning', 'wǒ'], ['想', 'new', 'xiǎng'], ['吃', 'new', ''], ['冰淇淋', 'new', 'bīngqílín']]);
  assert.deepEqual(r.counts, { known: 1, learning: 2, new: 3 });
  assert.equal(words[3].e, 'international relations');
  assert.deepEqual(words[3].decks, ['IR']);
  assert.equal(words[7].e, 'ice cream');
});

test('works with no dictionary at all', () => {
  const r = A.analyse('你好', null, new Map());
  assert.deepEqual(r.tokens.map(t => t.w), ['你', '好']);
});
