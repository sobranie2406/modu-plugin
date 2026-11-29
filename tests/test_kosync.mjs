import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import test from 'node:test';

const script = await readFile(new URL('../packages/kosync/main.js', import.meta.url), 'utf8');
const manifest = JSON.parse(await readFile(new URL('../packages/kosync/manifest.json', import.meta.url)));
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const execute = new AsyncFunction('input', 'modu', 'crypto', script);
const run = (input, modu) => execute(input, modu, webcrypto);
const actionInput = (actionId, locale = 'zh-CN') => ({actionId, locale, settings: {}});
const fingerprint = '1'.repeat(32);
const deviceId = '2'.repeat(32);
const pdf = {format: 'pdf', fingerprint, page: 24, pageCount: 100, percentage: 0.24, revision: 'one'};
const epub = {format: 'epub', fingerprint, position: 'epubcfi(/6/2!/4/4/1:0)', percentage: 0.2, revision: 'one'};
const remote = {document: fingerprint, progress: '15', percentage: 0.15, device: 'Kobo', timestamp: 1711111111};
const xpointer = '/html/body/DocFragment[4]/body/p[3]/text().23';
const syncedCfi = 'epubcfi(/6/8!/4/6/1:23)';
const epubRemote = {...remote, percentage: '0.57', progress: xpointer};

function fixture({localPositions = [pdf], remotePositions = [remote], confirmed = true,
    grants = manifest.capabilities, authorizeGrants = grants, auth = {authorized: 'OK'}, status = 200,
    epubPosition = async () => ({})} = {}) {
  const calls = [], requests = [], dialogs = [], applications = [], locators = [];
  let remoteIndex = 0, localIndex = 0;
  const storage = new Map([['device.json', JSON.stringify({id: deviceId})]]);
  const modu = {
    permissions: {
      status: async () => ({granted: grants}),
      request: async input => {
        calls.push(['authorize', input.capabilities]);
        return {granted: input.capabilities.filter(capability => authorizeGrants.includes(capability))};
      },
    },
    http: {request: async args => {
      requests.push(args);
      if (args.method === 'PUT') return {status: 200, text: '{}'};
      if (args.path === '/users/auth') return {status, text: JSON.stringify(auth)};
      const response = remotePositions[Math.min(remoteIndex++, remotePositions.length - 1)];
      return {status, text: typeof response === 'string' ? response : JSON.stringify(response)};
    }},
    reading: {
      position: async () => {
        calls.push(['local']);
        return localPositions[Math.min(localIndex++, localPositions.length - 1)];
      },
      applyPosition: async args => { applications.push(args); return {applied: true}; },
      epubPosition: async args => { locators.push(args); return epubPosition(args); },
    },
    ui: {confirm: async args => { dialogs.push(args); return {confirmed}; }},
    storage: {
      read: async ({name}) => ({text: storage.get(name) ?? null}),
      write: async ({name, text}) => { storage.set(name, text); },
    },
  };
  return {modu, calls, requests, dialogs, applications, locators, storage};
}

test('only signed manifest routes and local credentials are configured', () => {
  assert.equal(manifest.id, 'com.modu.kosync');
  assert.equal(manifest.minAppVersion, '1.3.13');
  assert.deepEqual(manifest.network.domains, ['sync.koreader.rocks']);
  assert.equal(manifest.network.request.baseUrlSetting, 'server_url');
  assert.equal(manifest.network.request.headers['X-Auth-Key'], '{secret.password}');
  assert.deepEqual(manifest.network.request.routes, [
    {method: 'GET', path: '/users/auth'},
    {method: 'GET', path: '/syncs/progress/:id'},
    {method: 'PUT', path: '/syncs/progress'},
  ]);
  const password = manifest.settings.find(setting => setting.key === 'password');
  assert.equal(password.type, 'secret');
  assert.equal(password.transform, 'md5');
  assert.equal(password.defaultValue, undefined);
  assert.ok(manifest.capabilities.includes('reading:epub-position'));
  assert.equal(manifest.settings.find(setting => setting.key === 'username').storage, 'device');
  assert.deepEqual(manifest.contributes.map(({surface, formats}) => [surface, formats]), [
    ['library', undefined], ['reader', ['epub', 'pdf']], ['reader', ['epub', 'pdf']], ['readerOpen', ['epub', 'pdf']],
  ]);
});

test('connection test does no local reads and requires a KOSync response', async () => {
  const f = fixture();
  assert.match((await run(actionInput('test-connection'), f.modu)).text, /连接成功/);
  assert.deepEqual(f.requests, [{method: 'GET', path: '/users/auth'}]);
  assert.deepEqual(f.calls, []);
  const bad = fixture({auth: {error: 'response text that must stay hidden'}, status: 401});
  assert.equal((await run(actionInput('test-connection'), bad.modu)).text, '认证失败。请检查用户名和密码。');
  const unrelated = fixture({auth: {error: 'other'}});
  assert.match((await run(actionInput('test-connection'), unrelated.modu)).text, /检查.*地址/);
});

test('PDF pull confirms and applies the original page even when rereading', async () => {
  const f = fixture();
  assert.match((await run(actionInput('pull'), f.modu)).text, /已跳转/);
  assert.match(f.dialogs[0].message, /本机 · 第 24 页/);
  assert.match(f.dialogs[0].message, /服务器 · Kobo · 第 15 页/);
  assert.deepEqual(f.applications, [{revision: 'one', page: 15}]);
  assert.deepEqual(f.requests.map(req => req.method), ['GET', 'GET']);
});

test('English locale localizes the action result and the position confirmation', async () => {
  const f = fixture();
  const result = await run(actionInput('pull', 'en-US'), f.modu);
  assert.equal(result.title, 'KOSync reading progress');
  assert.equal(result.text, 'Jumped to the synced position.');
  assert.match(f.dialogs[0].message, /This device · Page 24/);
  assert.match(f.dialogs[0].message, /Server · Kobo · Page 15/);
});

test('PDF push checks the remote record twice and puts only KOSync progress', async () => {
  const f = fixture();
  assert.match((await run(actionInput('push'), f.modu)).text, /已上传/);
  assert.match(f.dialogs[0].message, /Kobo · 第 15 页/);
  assert.deepEqual(f.requests, [
    {method: 'GET', path: '/syncs/progress/' + fingerprint},
    {method: 'GET', path: '/syncs/progress/' + fingerprint},
    {method: 'PUT', path: '/syncs/progress', body: {
      document: fingerprint, progress: '24', percentage: 0.24, device: 'Modu', device_id: deviceId,
    }},
  ]);
});

test('a fresh remote record or changed local revision cancels an approved push', async () => {
  for (const options of [
    {remotePositions: [remote, {...remote, progress: '16'}]},
    {remotePositions: [{}, remote]},
    {localPositions: [pdf, {...pdf, revision: 'two'}]},
  ]) {
    const f = fixture(options);
    assert.match((await run(actionInput('push'), f.modu)).text, /位置已变更|进度刚刚变更/);
    assert.equal(f.requests.some(req => req.method === 'PUT'), false);
  }
});

test('a remote change during pull confirmation leaves the current position alone', async () => {
  const f = fixture({remotePositions: [remote, {...remote, progress: '16'}]});
  assert.match((await run(actionInput('pull'), f.modu)).text, /进度刚刚变更/);
  assert.deepEqual(f.applications, []);
});

test('cancelled confirmations, malformed data and an unchanged position do not write', async () => {
  for (const options of [
    {confirmed: false},
    {remotePositions: ['<html>not KOSync</html>']},
    {remotePositions: [{...remote, progress: '101'}]},
    {remotePositions: [{...remote, document: '3'.repeat(32)}]},
    {remotePositions: [{...remote, progress: '24'}]},
    {status: 503},
  ]) {
    const f = fixture(options);
    await run(actionInput('push'), f.modu);
    assert.equal(f.requests.some(req => req.method === 'PUT'), false);
    assert.deepEqual(f.applications, []);
  }
});

test('EPUB pull applies the exact text location and labels the jump accordingly', async () => {
  const f = fixture({localPositions: [epub], remotePositions: [epubRemote], epubPosition: async () => ({cfi: syncedCfi})});
  assert.match((await run(actionInput('pull'), f.modu)).text, /已跳转/);
  assert.match(f.dialogs[0].message, /57\.0%.*原文位置/s);
  assert.deepEqual(f.locators, [{revision: 'one', xpointer}]);
  assert.deepEqual(f.applications, [{revision: 'one', cfi: syncedCfi}]);
});

test('EPUB pull falls back when the locator cannot be resolved or permission is unavailable', async () => {
  const options = {localPositions: [epub], remotePositions: [epubRemote]};
  const f = fixture(options);
  await run(actionInput('pull'), f.modu);
  assert.match(f.dialogs[0].message, /57\.0%/);
  assert.match(f.dialogs[0].message, /可能略有偏差/);
  assert.deepEqual(f.applications, [{revision: 'one', percentage: 0.57}]);
  const refused = fixture({...options, confirmed: false});
  await run(actionInput('pull'), refused.modu);
  assert.deepEqual(refused.applications, []);
  const denied = fixture({...options, grants: manifest.capabilities.filter(cap => cap !== 'reading:epub-position')});
  await run(actionInput('pull'), denied.modu);
  assert.deepEqual(denied.locators, []);
  assert.deepEqual(denied.applications, [{revision: 'one', percentage: 0.57}]);
});

test('EPUB push only uploads an exact XPointer and honors the current revision', async () => {
  const localPointer = '/body[1]/DocFragment[1]/body[1]/p[2]/text()[1].0';
  const options = {localPositions: [epub], remotePositions: [epubRemote],
    epubPosition: async () => ({xpointer: localPointer})};
  const f = fixture(options);
  assert.match((await run(actionInput('push'), f.modu)).text, /已上传/);
  assert.deepEqual(f.locators, [{revision: 'one'}]);
  assert.deepEqual(f.requests.map(req => req.method), ['GET', 'GET', 'PUT']);
  assert.deepEqual(f.requests.at(-1).body, {
    document: fingerprint, progress: localPointer, percentage: 0.2, device: 'Modu', device_id: deviceId,
  });

  for (const change of [
    {epubPosition: async () => ({})},
    {epubPosition: async () => ({xpointer: 'epubcfi(/6/2!/4/4:0)'})},
    {grants: manifest.capabilities.filter(cap => cap !== 'reading:epub-position')},
    {localPositions: [epub, {...epub, revision: 'two'}]},
    {remotePositions: [epubRemote, {...epubRemote, progress: '/body/DocFragment[5]/body/p'}]},
    {remotePositions: [{...epubRemote, progress: localPointer}]},
  ]) {
    const blocked = fixture({...options, ...change});
    await run(actionInput('push'), blocked.modu);
    assert.equal(blocked.requests.some(req => req.method === 'PUT'), false);
  }
});

test('a denied permission never reads a book or connects', async () => {
  const f = fixture({grants: [], authorizeGrants: ['net:request']});
  assert.match((await run(actionInput('pull'), f.modu)).text, /权限/);
  assert.deepEqual(f.requests, []);
  assert.deepEqual(f.calls, [['authorize', ['net:http', 'net:request', 'reading:position-read', 'ui:dialog', 'reading:position-write']]]);
});

test('already granted network permissions and newly granted reader permissions work in one invocation', async () => {
  const f = fixture({
    grants: ['net:http', 'net:request'],
    authorizeGrants: manifest.capabilities,
  });
  assert.match((await run(actionInput('pull'), f.modu)).text, /已跳转/);
  assert.deepEqual(f.calls[0], ['authorize', ['reading:position-read', 'ui:dialog', 'reading:position-write']]);
  assert.deepEqual(f.applications, [{revision: 'one', page: 15}]);
});

test('private books never send a document fingerprint to the server', async () => {
  const f = fixture({localPositions: [{...pdf, private: true}]});
  assert.match((await run(actionInput('push'), f.modu)).text, /私密书籍/);
  assert.deepEqual(f.requests, []);

  const rejected = fixture();
  rejected.modu.reading.position = async () => { throw Object.assign(new Error(), {moduCode: 'permission'}); };
  await assert.rejects(run(actionInput('pull'), rejected.modu), {moduCode: 'permission'});
  assert.deepEqual(rejected.requests, []);
});

test('new device identity stays stable for later uploads', async () => {
  const f = fixture({remotePositions: [{}]});
  f.storage.clear();
  await run(actionInput('push'), f.modu);
  await run(actionInput('push'), f.modu);
  const ids = f.requests.filter(req => req.method === 'PUT').map(req => req.body.device_id);
  assert.equal(ids.length, 2);
  assert.match(ids[0], /^[a-f0-9]{32}$/);
  assert.equal(ids[0], ids[1]);
});

const autoInput = {...actionInput('auto-pull'), settings: {auto_pull_on_open: true}};
test('opening a book applies a newer remote position without a confirmation or upload', async () => {
  for (const local of [pdf, epub]) {
    const f = fixture({localPositions: [{...local, updatedAtMs: remote.timestamp * 1000 - 1000}]});
    await run(autoInput, f.modu);
    assert.deepEqual(f.applications, [{revision: 'one', ...(local === pdf ? {page: 15} : {percentage: 0.15})}]);
    assert.deepEqual(f.dialogs, []);
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].method, 'GET');
  }
});

test('automatic EPUB pull honors exact locations even at an unchanged percentage', async () => {
  const f = fixture({localPositions: [{...epub, updatedAtMs: 0}],
    remotePositions: [{...epubRemote, percentage: epub.percentage}],
    epubPosition: async () => ({cfi: syncedCfi})});
  await run(autoInput, f.modu);
  assert.deepEqual(f.locators, [{revision: 'one', xpointer}]);
  assert.deepEqual(f.applications, [{revision: 'one', cfi: syncedCfi}]);
  assert.deepEqual(f.requests.map(req => req.method), ['GET']);
  assert.deepEqual(f.dialogs, []);
});

test('an invalidated EPUB position never falls back to a late percentage jump', async () => {
  const f = fixture({localPositions: [{...epub, updatedAtMs: 0}], remotePositions: [epubRemote],
    epubPosition: async () => { throw Object.assign(new Error(), {moduCode: 'stale'}); }});
  await run(autoInput, f.modu);
  assert.deepEqual(f.locators, [{revision: 'one', xpointer}]);
  assert.deepEqual(f.applications, []);
});

test('automatic pull ignores old, equal, undated, future and own-device records', async () => {
  const local = {...pdf, updatedAtMs: remote.timestamp * 1000};
  for (const change of [{}, {timestamp: remote.timestamp - 1}, {timestamp: null}, {timestamp: true},
      {timestamp: Date.now()}, {timestamp: remote.timestamp + 1, device_id: deviceId}]) {
    const f = fixture({localPositions: [local], remotePositions: [{...remote, ...change}]});
    await run(autoInput, f.modu);
    assert.deepEqual(f.applications, []);
  }
  const f = fixture({localPositions: [local]});
  await run(actionInput('pull'), f.modu);
  assert.equal(f.applications.length, 1);
});

test('disabled activation, private books and missing permissions perform no network request', async () => {
  for (const [input, options] of [[actionInput('auto-pull'), {}],
      [autoInput, {localPositions: [{...pdf, private: true}]}], [autoInput, {grants: []}]]) {
    const f = fixture(options);
    await run(input, f.modu);
    assert.deepEqual(f.requests, []);
    assert.deepEqual(f.dialogs, []);
    assert.ok(f.calls.every(([kind]) => kind !== 'authorize'));
  }
});
