// Say it: comparing what the offline speech recogniser heard with the card (app/sayit.js).
// The full Say it run with the microphone is in voice.test.mjs, where the speech pack is downloaded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const S = createRequire(import.meta.url)('../app/sayit.js');

const DICT = { 他: ['tā'], 她: ['tā'], 是: ['shì'], 事: ['shì'], 号: ['háo', 'hào'], 好: ['hǎo', 'hào'], 你: ['nǐ'], 们: ['men'], 嗯: ['ēn'], 吗: ['ma'], 里: ['lǐ'], 礼: ['lǐ'], 拜: ['bài'], 派: ['pài'] };
const rd = ch => DICT[ch] || [];

test('pinyin helpers: tone marks off, tones, syllables', () => {
  assert.equal(S.toneless('Nǚ'), 'nv'); assert.equal(S.toneless('lǜ'), 'lv'); assert.equal(S.toneless('hǎo'), 'hao');
  assert.deepEqual(['mā', 'má', 'mǎ', 'mà', 'ma'].map(S.toneOf), [1, 2, 3, 4, 0]);
  assert.deepEqual(S.syllables('Nǐ hǎo! Nǐ shēntǐ hǎo ma?'), ['Nǐ', 'hǎo', 'Nǐ', 'shēn', 'tǐ', 'hǎo', 'ma']);
  assert.deepEqual(S.targetItems('你好！', 'nǐ hǎo'), [{ ch: '你', py: 'nǐ' }, { ch: '好', py: 'hǎo' }]);
  assert.deepEqual(S.targetItems('你好吗', 'nǐ hǎo'), [{ ch: '你', py: '' }, { ch: '好', py: '' }, { ch: '吗', py: '' }], 'counts differ: no pinyin guessed');
});

test('exact match, same-sounding character, wrong and missed characters', () => {
  let r = S.check('你好', 'nǐ hǎo', '你好。', rd);
  assert.deepEqual([r.right, r.total, r.heard], [2, 2, '你好']);
  r = S.check('你好', 'nǐ hǎo', '你号', rd);
  assert.deepEqual(r.items.map(x => [x.ok, x.same, x.got]), [[true, false, '你'], [true, true, '号']], '号 hào sounds like 好 hǎo apart from the tone');
  r = S.check('她是', 'tā shì', '他事', rd);
  assert.equal(r.right, 2);
  r = S.check('礼拜', 'lǐbài', '礼派', rd);
  assert.deepEqual(r.items.map(x => [x.ok, x.got]), [[true, '礼'], [false, '派']]);
  r = S.check('你们好', 'nǐmen hǎo', '你好', rd);
  assert.deepEqual(r.items.map(x => [x.ch, x.ok, x.got]), [['你', true, '你'], ['们', false, ''], ['好', true, '好']]);
  r = S.check('你好', 'nǐ hǎo', '', rd);
  assert.deepEqual([r.right, r.heard], [0, '']);
  r = S.check('你好', 'nǐ hǎo', 'hello', rd);
  assert.equal(r.heard, '', 'English is ignored');
});

test('extra words before or after the card are ignored', () => {
  const r = S.check('礼拜', 'lǐbài', '嗯礼拜吗', rd);
  assert.deepEqual(r.items.map(x => [x.ok, x.got]), [[true, '礼'], [true, '拜']]);
  const r2 = S.check('里', '', '礼', rd);
  assert.equal(r2.right, 1, 'no pinyin on the card: the dictionary decides');
});

test('listening stops by itself once most of the text was heard', () => {
  assert.equal(S.enough('你好', '你'), false);
  assert.equal(S.enough('你好', '你号'), true);
  assert.equal(S.enough('昨天是礼拜二', '昨天是礼'), false);
  assert.equal(S.enough('昨天是礼拜二', '昨天是礼拜'), true);
});
