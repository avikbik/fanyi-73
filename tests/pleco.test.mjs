// Unit tests for the Pleco file reader and writer (app/pleco.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const P = createRequire(import.meta.url)('../app/pleco.js');

test('tone marks to Pleco tone numbers', () => {
  assert.equal(P.toNumbers('nǐ hǎo'), 'ni3hao3');
  assert.equal(P.toNumbers('guó|jì guān|xi'), 'guo2ji4guan1xi');
  assert.equal(P.toNumbers('nǚ'), 'nu:3');
  assert.equal(P.toNumbers('Zhōngguó'), 'Zhong1guo2');
  assert.equal(P.toNumbers('yìng [yāoqǐng]'), 'ying4[yao1qing3]');
});

test('Pleco tone numbers to tone marks', () => {
  assert.equal(P.toMarks('ni3hao3'), 'nǐhǎo');
  assert.equal(P.toMarks('ni3 hao3'), 'nǐ hǎo');
  assert.equal(P.toMarks('xie4xie5'), 'xièxie');
  assert.equal(P.toMarks('lu:4'), 'lǜ');
  assert.equal(P.toMarks('gou3'), 'gǒu');
  assert.equal(P.toMarks('shui3'), 'shuǐ');
  assert.equal(P.toMarks('liu2'), 'liú');
  assert.equal(P.toMarks('Bei3jing1'), 'Běijīng');
  assert.equal(P.toMarks('nǐ hǎo'), 'nǐ hǎo');
});

test('export writes Pleco categories and tab-separated cards', () => {
  const txt = P.exportDeck('NPCR', [
    ['你好', 'nǐ hǎo', 'hello', '', '', '', 'Lesson 1', 'a'],
    ['谢谢', 'xièxie', 'thanks\twith a tab', '', '', '', 'Lesson 1', 'b'],
    ['国际', 'guó|jì', 'international', '', '', '', 'Lesson 2 / Politics', 'c'],
    ['好', 'hǎo', 'good', '', '', '', '', 'd'],
  ]);
  assert.equal(txt, '//NPCR/Lesson 1\n你好\tni3hao3\thello\n谢谢\txie4xie\tthanks with a tab\n//NPCR/Lesson 2 - Politics\n国际\tguo2ji4\tinternational\n//NPCR\n好\thao3\tgood\n');
});

test('round trip: export then import keeps every word, pinyin, meaning and category', () => {
  const cards = [['你好', 'nǐ hǎo', 'hello', '', '', '', 'Greetings', 'a'], ['绿色', 'lǜsè', 'green', '', '', '', 'Colours', 'b']];
  const back = P.parseList(P.exportDeck('Mine', cards), 'Mine.txt');
  assert.deepEqual(back, [
    { h: '你好', p: 'nǐhǎo', e: 'hello', c: 'Greetings' },
    { h: '绿色', p: 'lǜsè', e: 'green', c: 'Colours' },
  ]);
});

test('reads a Pleco export with traditional characters and formatting marks', () => {
  const pleco = '﻿//HSK/Level 1\n我们[我們]\two3men5\twe; us\n爱[愛]\tai4\tverb love\n\n//Other\n中国\tZhong1guo2\tChina\n';
  assert.deepEqual(P.parseList(pleco, 'flash.txt'), [
    { h: '我们', p: 'wǒmen', e: 'we; us (traditional: 我們)', c: 'Level 1' },
    { h: '爱', p: 'ài', e: 'verb love (traditional: 愛)', c: 'Level 1' },
    { h: '中国', p: 'Zhōngguó', e: 'China', c: 'Other' },
  ]);
});

test('reads a CSV with a header and quoted commas', () => {
  const csv = 'Hanzi,Pinyin,English\n你好,nǐ hǎo,"hello, hi"\r\n再见,zai4jian4,goodbye\n';
  assert.deepEqual(P.parseList(csv, 'words.csv'), [
    { h: '你好', p: 'nǐ hǎo', e: 'hello, hi', c: '' },
    { h: '再见', p: 'zàijiàn', e: 'goodbye', c: '' },
  ]);
});

test('lines without pinyin or meaning are kept, duplicates dropped', () => {
  assert.deepEqual(P.parseList('学习\n学习\n书\tshu1\n', 'a.txt'), [
    { h: '学习', p: '', e: '', c: '' }, { h: '书', p: 'shū', e: '', c: '' }]);
});

test('Pleco lookup link', () => {
  assert.equal(P.lookupWord('如果……，……'), '如果');
  assert.equal(P.plecoURL('你好'), 'plecoapi://x-callback-url/s?q=%E4%BD%A0%E5%A5%BD');
  assert.equal(P.plecoURL('你好', true), 'intent://x-callback-url/s?q=%E4%BD%A0%E5%A5%BD#Intent;scheme=plecoapi;package=com.pleco.chinesesystem;launchFlags=0x10000000;end');
});
