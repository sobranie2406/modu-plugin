import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = new URL('../packages/perspective-marks/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('manifest.json', source), 'utf8'));
const defaults = Object.fromEntries(
  manifest.settings.map(({key, defaultValue}) => [key, defaultValue]),
);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const run = new AsyncFunction('input', 'modu', await readFile(new URL('main.js', source), 'utf8'));
const required = ['book:content', 'reader:marks', 'reading:position-read'];

function reader(text, offset = 0) {
  const published = [];
  const calls = [];
  return { published, calls, modu: {
    permissions: {
      status: async () => ({granted: required}),
      request: async () => { throw Error('unexpected permission prompt'); },
    },
    reading: {locate: async () => ({characterOffset: offset})},
    books: {segments: async ({from, maxCharacters}) => {
      calls.push(from);
      const end = Math.min(from + maxCharacters, text.length);
      return {
        href: 'chapter.xhtml',
        offsetBase: from,
        text: text.slice(from, end),
        characterOffset: offset >= from && offset < end ? offset - from : null,
        truncated: end < text.length,
      };
    }},
    reader: {publishMarks: async (table) => { published.push(table); }},
  }};
}

test('automatic runs wait quietly for all three grants', async () => {
  const ctx = reader('◆ 角色甲 ◆\n正文');
  ctx.modu.permissions.status = async () => ({granted: ['book:content']});
  assert.deepEqual(await run({settings: defaults, actionId: 'auto-perspective'}, ctx.modu),
    {title: '', text: ''});
  assert.deepEqual(ctx.calls, []);
  assert.deepEqual(ctx.published, []);
});

test('a partial manual grant does not start reading', async () => {
  const ctx = reader('◆ 角色甲 ◆\n正文');
  ctx.modu.permissions.status = async () => ({granted: ['book:content']});
  ctx.modu.permissions.request = async ({capabilities}) => {
    assert.deepEqual(capabilities, ['reader:marks', 'reading:position-read']);
    return {granted: ['reader:marks']};
  };
  assert.match((await run({settings: defaults, actionId: 'mark-perspective'}, ctx.modu)).text,
    /权限/);
  assert.deepEqual(ctx.calls, []);
});

test('both divider forms use their actual starts and skip marked prose', async () => {
  const text = '起始内容\n\n◆ 角色甲 ◆\n前文\n他说◆这是正文。\n\n角色乙◆小标题\n后文';
  const ctx = reader(text);
  await run({settings: defaults, actionId: 'auto-perspective'}, ctx.modu);
  const {marks} = ctx.published[0];
  assert.deepEqual(marks.map(mark => [mark.from, mark.label['zh-CN']]),
    [[0, '视角 · 开场'], [text.indexOf('◆ 角色甲'), '视角 · 角色甲'],
      [text.indexOf('角色乙◆'), '视角 · 角色乙']]);
  assert.ok(marks.every(mark => mark.kind === 'badge'));
});

test('overlapping backfill publishes the preceding divider only once', async () => {
  const text = '◆ 角色甲 ◆\n' + '正文。'.repeat(3100) +
    '\n角色乙◆小标题\n' + '后续。'.repeat(2100);
  const ctx = reader(text, 8700);
  await run({settings: defaults, actionId: 'auto-perspective'}, ctx.modu);
  assert.deepEqual(ctx.calls, [6700, 0]);
  const {marks} = ctx.published[0];
  assert.deepEqual(marks.map(mark => mark.from), [0, text.indexOf('角色乙◆')]);
  assert.equal(marks.find(mark => mark.from <= 8700 && mark.to > 8700).label.en, '角色甲');
});

test('an empty result clears an existing chapter table', async () => {
  const ctx = reader('这是没有分隔符的一段正文。');
  await run({settings: defaults, actionId: 'auto-perspective'}, ctx.modu);
  assert.deepEqual(ctx.published, [{href: 'chapter.xhtml', revision: 'empty', marks: []}]);
});
