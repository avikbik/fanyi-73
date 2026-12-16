// Unit tests for the translation tidy-up (app/voice/tr-text.js): Chinese punctuation and English capitals.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { fixZh, fixEn, fix } = createRequire(import.meta.url)('../app/voice/tr-text.js');

test('Chinese output gets Chinese punctuation and no stray spaces', () => {
  assert.equal(fixZh('你好,很高兴认识你。 我叫大卫,来自尼泊尔。'), '你好，很高兴认识你。我叫大卫，来自尼泊尔。');
  assert.equal(fixZh('这件夹克多少钱? 这对我来说有点太贵了。'), '这件夹克多少钱？这对我来说有点太贵了。');
  assert.equal(fixZh('达尼乌斯说:“现在就够了 。 "'), '达尼乌斯说：“现在就够了。”');
  assert.equal(fixZh('他说"你好"。'), '他说“你好”。');
  assert.equal(fixZh('达尔豪西大学(Dalhousie University)医学教授'), '达尔豪西大学（Dalhousie University）医学教授');
  assert.equal(fixZh('我们走吧.'), '我们走吧。');
});

test('numbers, times and English words keep their own marks', () => {
  assert.equal(fixZh('会议在3:00开始,费用是1,000元。'), '会议在3:00开始，费用是1,000元。');
  assert.equal(fixZh('价格是3.5元。'), '价格是3.5元。');
  assert.equal(fixZh('我用 iPhone 拍照,很好。'), '我用 iPhone 拍照，很好。');
  assert.equal(fixZh('Hello, world.'), 'Hello, world.', 'no Chinese: unchanged');
});

test('English output starts every sentence with a capital letter', () => {
  assert.equal(fixEn('How much is this dress? is it too expensive?'), 'How much is this dress? Is it too expensive?');
  assert.equal(fixEn('this is e.g. fine. it costs 3.5 dollars.'), 'This is e.g. fine. It costs 3.5 dollars.');
  assert.equal(fixEn('hello , world .'), 'Hello, world.');
  assert.equal(fix('你好,朋友', 'en-zh'), '你好，朋友');
  assert.equal(fix('hi. ok', 'zh-en'), 'Hi. Ok');
});
