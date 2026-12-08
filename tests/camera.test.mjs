// Unit tests for the camera translator's text handling (app/camera.js). The full flow runs in voice.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = {}; vm.runInNewContext(readFileSync(new URL('../app/camera.js', import.meta.url), 'utf8'), ctx);
const { sentences, split, pieces, maxTokens, homography } = ctx.Camera._test;
const box = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const plain = (v) => JSON.parse(JSON.stringify(v));

test('a wrapped paragraph is joined, then split into sentences', () => {
  const lines = [
    { text: '国务院总理作政府工作报告，回顾了过去', row: 0, box: box(0, 0, 500, 30) },
    { text: '一年的工作。报告指出，要坚持稳中求进', row: 1, box: box(0, 40, 498, 30) },
    { text: '的工作总基调。', row: 2, box: box(0, 80, 120, 30) },
  ];
  assert.deepEqual(plain(sentences(lines)), ['国务院总理作政府工作报告，回顾了过去一年的工作。', '报告指出，要坚持稳中求进的工作总基调。']);
});

test('short lines of a sign stay separate', () => {
  const lines = [
    { text: '欢迎光临 Welcome', row: 0, box: box(0, 0, 300, 30) },
    { text: '请勿吸烟 No smoking', row: 1, box: box(0, 40, 320, 30) },
    { text: '出口 Exit', row: 2, box: box(0, 80, 140, 30) },
  ];
  assert.equal(sentences(lines).length, 3);
});

test('English sentences split at full stops, not inside numbers', () => {
  assert.deepEqual(plain(split('GDP grew 5.2 per cent. The report said so.')), ['GDP grew 5.2 per cent.', 'The report said so.']);
});

test('on a bilingual sign only the Chinese parts are translated', () => {
  assert.deepEqual(plain(pieces('营业时间 Opening hours：09:00-21:00', 'zh-en')).map(s => s.trim()), ['营业时间']);
  assert.deepEqual(plain(pieces('请勿吸烟', 'zh-en')), ['请勿吸烟']);
  assert.ok(maxTokens('出口', 'zh-en') <= 16);
});

test('perspective transform maps the corners exactly', () => {
  const p = [[0, 0], [100, 0], [100, 50], [0, 50]], q = [[10, 20], [200, 5], [210, 160], [0, 140]], T = homography(p, q);
  for (let i = 0; i < 4; i++) { const [x, y] = p[i], z = T[6] * x + T[7] * y + 1;
    assert.ok(Math.abs((T[0] * x + T[1] * y + T[2]) / z - q[i][0]) < 1e-6 && Math.abs((T[3] * x + T[4] * y + T[5]) / z - q[i][1]) < 1e-6); }
});
