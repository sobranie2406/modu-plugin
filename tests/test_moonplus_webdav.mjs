import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';

const plugin = new URL('../packages/moonplus-webdav/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('manifest.json', plugin), 'utf8'));
const script = await readFile(new URL('main.js', plugin), 'utf8');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const execute = new AsyncFunction('input', 'modu', script);

const book = {filename: '文集/测试书.epub', bookName: '测试书', author: '作者'};
const event = {filename: book.filename, device_id: 'kindle', start_time: 1700000000, duration: 60};
const hour = Math.floor(event.start_time / 3600) * 3600;
const requireScopes = [
  'library:moonplus-import', 'ui:dialog',
];

function fixture({catalog = [book], index = JSON.stringify(catalog),
  progress = '1700000200123*4@0#4826:45.7%', stats = '[]', notes = '{}',
  selected = options => options[0], response = {status: 'imported'},
  granted = requireScopes, requested = [], chunkSize = 8000,
  overrideRead} = {}) {
  const reads = [], choices = [], imports = [], requests = [];
  const raw = {index, progress, stats, notes};
  const modu = {
    permissions: {
      status: async () => ({granted}),
      request: async args => { requests.push(args); return {granted: requested}; },
    },
    ui: {
      select: async ({title, options}) => {
        choices.push({title, options});
        return {selected: selected(options, choices.length)};
      },
    },
    library: {
      moonplusRead: async args => {
        reads.push(args);
        const replaced = overrideRead?.(args);
        if (replaced) return replaced;
        const text = raw[args.kind].slice(args.offset, args.offset + chunkSize);
        const next = args.offset + text.length;
        return {text, nextOffset: next < raw[args.kind].length ? next : null};
      },
      moonplusImport: async args => { imports.push(args); return response; },
    },
  };
  const run = locale => execute({locale: locale ?? 'zh-CN', actionId: 'import-book'}, modu);
  return {run, reads, choices, imports, requests};
}

test('manifest has one manual library action and no HTTP write permission', () => {
  assert.equal(manifest.id, 'com.modu.moonplus-webdav');
  assert.equal(manifest.minAppVersion, '1.3.13');
  assert.deepEqual(manifest.capabilities, ['script:run', ...requireScopes, 'settings:device']);
  assert.deepEqual(manifest.contributes.map(({id, surface}) => [id, surface]), [['import-book', 'library']]);
  assert.equal(manifest.network, undefined);
  assert.deepEqual(manifest.settings.map(({key, type, storage}) => [key, type, storage]), [
    ['server_url', 'text', 'device'], ['username', 'text', 'device'], ['password', 'secret', undefined],
  ]);
});

test('denied capabilities stop before touching WebDAV', async () => {
  const f = fixture({granted: ['ui:dialog']});
  assert.match((await f.run()).text, /授权/);
  assert.deepEqual(f.requests[0].capabilities, ['library:moonplus-import']);
  assert.equal(f.reads.length, 0);
});

test('one selected book and valid reading records reach the native import flow', async () => {
  const f = fixture({
    granted: [],
    requested: requireScopes,
    catalog: [book, {filename: '其他.epub', bookName: '其他'}],
    notes: JSON.stringify({kindle: [{text: '选中文字'}]}),
    stats: JSON.stringify([event, {...event, page: 2}, {...event, filename: '其他.epub'}]),
    chunkSize: 5,
  });
  assert.match((await f.run()).text, /已导入书籍.*\n.*月读笔记 1 条/);
  assert.match(f.choices[0].options[0], /测试书 · 作者\n文集\/测试书.epub/);
  assert.ok(f.reads.filter(({kind}) => kind === 'index').length > 1);
  assert.ok(f.reads.filter(({kind}) => kind !== 'index').every(({path}) => path === book.filename));
  assert.deepEqual(f.imports, [{
    path: book.filename, title: '测试书', author: '作者',
    progress: {updatedAtMs: 1700000200123, chapterIndex: 4, volume: 0, offset: 4826, fraction: 0.457},
    readingTimes: [{startedAtMs: hour * 1000, seconds: 60, updatedAtMs: 1700000000000}],
  }]);
});

test('missing and invalid catalogs never import', async () => {
  for (const index of ['', '{"books":[]}', '<html>', '[]']) {
    const f = fixture({index});
    await f.run();
    assert.equal(f.choices.length, 0);
    assert.equal(f.imports.length, 0);
  }
});

test('unsupported extensions and unsafe paths are not offered', async () => {
  const unsafe = ['../x.epub', '/x.epub', 'x.exe', 'C:/x.epub', 'a\\x.epub', 'a//x.epub',
    'a/./x.epub', 'a/../x.epub', 'a/\u0000x.epub', 'a/x.cbz', '.Moon+/x.epub', 'foo/.hidden/x.epub', '.hidden.epub'];
  const f = fixture({catalog: [...unsafe.map(filename => ({filename})), book], selected: () => null});
  assert.match((await f.run('en')).text, /Cancelled/);
  assert.equal(f.choices[0].options.length, 1);
  assert.deepEqual(f.reads.map(call => call.kind), ['index']);
  assert.equal(f.imports.length, 0);
});

test('catalog remains selectable beyond a single dialog page', async () => {
  const catalog = Array.from({length: 30}, (_, i) => ({filename: '目录' + i + '/书' + i + '.epub'}));
  const f = fixture({catalog, selected: (options, page) => page === 1 ? '下一页' : options[3]});
  await f.run();
  assert.equal(f.choices.length, 2);
  assert.equal(f.imports[0].path, '目录27/书27.epub');
});

test('conflicting basenames skip shared sidecars and ignore unqualified stats', async () => {
  const f = fixture({
    catalog: [book, {filename: '副本/测试书.epub', bookName: '副本'}],
    stats: JSON.stringify([event, {...event, filename: '测试书.epub', start_time: 1700000060}]),
  });
  assert.match((await f.run()).text, /同名/);
  assert.deepEqual(f.reads.map(call => call.kind), ['index', 'stats']);
  assert.ok(!('progress' in f.imports[0]));
  assert.equal(f.imports[0].readingTimes.length, 1);
});

test('oversized and non-advancing input is rejected', async () => {
  const tooLarge = fixture({overrideRead: () => ({status: 'too-large'})});
  assert.match((await tooLarge.run()).text, /文件过大/);
  assert.equal(tooLarge.choices.length, 0);
  const stuck = fixture({overrideRead: () => ({text: '[', nextOffset: 0})});
  assert.match((await stuck.run()).text, /数据不完整/);
  assert.equal(stuck.reads.length, 1);
});

test('supports old timestamps and keeps malformed sidecars out of the import', async () => {
  const f = fixture({progress: '{1700000200}*4:78%', stats: 'broken', notes: ''});
  assert.match((await f.run()).text, /部分月读记录/);
  assert.deepEqual(f.imports[0].readingTimes, []);
  assert.deepEqual(f.imports[0].progress, {updatedAtMs: 1700000200000, chapterIndex: 4, volume: 0, fraction: .78});
});

test('statistics exported by Modu do not re-enter the local reading history', async () => {
  const f = fixture({stats: JSON.stringify([
    event, {...event, device_id: 'modu-example', start_time: event.start_time + 60},
  ])});
  await f.run();
  assert.deepEqual(f.imports[0].readingTimes, [
    {startedAtMs: hour * 1000, seconds: 60, updatedAtMs: event.start_time * 1000},
  ]);
});

test('future position and statistics cannot block a book import', async t => {
  const now = Date.UTC(2026, 10, 30, 8, 15);
  t.mock.method(Date, 'now', () => now);
  const withinTolerance = now + 60000;
  const farFuture = now + 1200000;
  const f = fixture({
    progress: farFuture + '*4:78%',
    stats: JSON.stringify([
      {...event, start_time: withinTolerance},
      {...event, start_time: farFuture},
      {...event, start_time: now, last_time: farFuture, event_count: 2},
    ]),
  });
  assert.match((await f.run()).text, /已导入书籍.*\n.*部分月读记录/);
  assert.ok(!('progress' in f.imports[0]));
  assert.deepEqual(f.imports[0].readingTimes, [
    {startedAtMs: Math.floor(withinTolerance / 3600000) * 3600000,
      seconds: 60, updatedAtMs: withinTolerance},
  ]);
});

test('page events and their later hourly rollup import to the same record', async () => {
  const raw = [event, {...event, start_time: event.start_time + 60}];
  const rollup = {...event, start_time: hour, duration: 120, event_count: 2, last_time: raw[1].start_time};
  const otherHour = {...event, start_time: hour + 3650};
  const before = fixture({stats: JSON.stringify([...raw, ...raw, otherHour])});
  const after = fixture({stats: JSON.stringify([...raw, rollup, rollup, otherHour])});
  const compacted = fixture({stats: JSON.stringify([rollup, otherHour])});
  await before.run();
  await after.run();
  await compacted.run();
  assert.deepEqual(before.imports[0].readingTimes, [
    {startedAtMs: hour * 1000, seconds: 120, updatedAtMs: raw[1].start_time * 1000},
    {startedAtMs: (hour + 3600) * 1000, seconds: 60, updatedAtMs: otherHour.start_time * 1000},
  ]);
  assert.deepEqual(after.imports[0].readingTimes, before.imports[0].readingTimes);
  assert.deepEqual(compacted.imports[0].readingTimes, before.imports[0].readingTimes);
});

test('ambiguous cross-hour rollups and same-start per-device copies never inflate time', async () => {
  const crossHour = {...event, start_time: hour - 1800, duration: 180, event_count: 3, last_time: event.start_time};
  const f = fixture({stats: JSON.stringify([crossHour, event,
    {...event, device_id: 'replica', duration: 45}])});
  await f.run();
  assert.deepEqual(f.imports[0].readingTimes, [
    {startedAtMs: hour * 1000, seconds: 60, updatedAtMs: event.start_time * 1000},
  ]);
});

test('large histories are bounded to the newest 128 rows', async () => {
  const events = Array.from({length: 150}, (_, i) => ({...event, start_time: hour + i * 3600}));
  const f = fixture({stats: JSON.stringify(events)});
  assert.match((await f.run()).text, /128 个小时/);
  assert.equal(f.imports[0].readingTimes.length, 128);
  assert.equal(f.imports[0].readingTimes[0].startedAtMs, events[22].start_time * 1000);
});
