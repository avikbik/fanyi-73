// Unit tests for the camera-reading geometry (app/voice/ocr-core.mjs). The full read is tested in voice.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { minAreaRect, readingOrder, resize } from '../app/voice/ocr-core.mjs';

test('smallest rectangle around a tilted box keeps the long side along the text', () => {
  const a = 10 * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const pts = [[0, 0], [100, 0], [100, 20], [0, 20]].map(([x, y]) => [50 + x * c - y * s, 50 + x * s + y * c]);
  const r = minAreaRect(pts);
  assert.ok(Math.abs(r.w - 100) < 0.01 && Math.abs(r.h - 20) < 0.01, JSON.stringify(r));
  assert.ok(Math.abs(Math.atan2(r.uy, r.ux) - a) < 0.001);
});

const box = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
test('lines are put in reading order: rows top to bottom, pieces on a row left to right', () => {
  const lines = [
    { text: 'second row right', box: box(300, 60, 100, 20) },
    { text: 'first row', box: box(10, 10, 300, 20) },
    { text: 'second row left', box: box(10, 62, 200, 20) },
  ];
  const out = readingOrder(lines);
  assert.deepEqual(out.map(l => l.text), ['first row', 'second row left', 'second row right']);
  assert.deepEqual(out.map(l => l.row), [0, 1, 1]);
});

test('vertical columns are read right to left', () => {
  const lines = [{ text: 'left', box: box(10, 10, 40, 200), vertical: true }, { text: 'right', box: box(100, 10, 40, 200), vertical: true }];
  assert.deepEqual(readingOrder(lines).map(l => l.text), ['right', 'left']);
});

test('resize averages when shrinking', () => {
  const img = { width: 2, height: 2, data: new Uint8ClampedArray([0, 0, 0, 255, 200, 200, 200, 255, 0, 0, 0, 255, 200, 200, 200, 255]) };
  const out = resize(img, 1, 1);
  assert.equal(out.data[0], 100);
});
