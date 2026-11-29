const locale = typeof input.locale === 'string' ? input.locale
  : typeof navigator === 'object' ? navigator.language : 'zh';
const localize = (chinese, english) => /^zh(?:[-_]|$)/i.test(locale) ? chinese : english;
const title = localize('KOSync 阅读进度', 'KOSync reading progress');
const result = text => ({title, text});
const percentage = value => {
  const number = typeof value === 'string' && /^(?:[01](?:\.\d+)?|\.\d+)$/.test(value)
    ? Number(value) : value;
  return typeof number === 'number' && number >= 0 && number <= 1 ? number : null;
};
const percentLabel = value => (value * 100).toFixed(1) + '%';
const epubPermission = 'reading:epub-position';
const isXPointer = value => typeof value === 'string' &&
  /^\/(?:html(?:\[1\])?\/)?body(?:\[1\])?\/DocFragment(?:\[[1-9]\d*\])?(?=\/|\.|$)/.test(value) &&
  value.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(value);

class SyncError extends Error {}

async function request(method, path, body) {
  const response = await modu.http.request({method, path, ...(body === undefined ? {} : {body})});
  if (response.status === 401)
    throw new SyncError(localize('认证失败。请检查用户名和密码。', 'Check your username and password.'));
  if (!Number.isInteger(response.status) || response.status < 200 || response.status >= 300)
    throw new SyncError(localize('请求失败。请检查服务器地址。', 'The request failed. Check your server URL.'));
  return response.text;
}

function objectResponse(text) {
  const invalid = localize('服务器返回了无效数据。', 'The server returned an invalid response.');
  let data;
  try { data = JSON.parse(text); } catch (_) { throw new SyncError(invalid); }
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new SyncError(invalid);
  return data;
}

async function remotePosition(path, local) {
  const data = objectResponse(await request('GET', path));
  if (Object.keys(data).length === 0) return null;
  const fraction = percentage(data.percentage);
  const progress = typeof data.progress === 'number' ? String(data.progress) : data.progress;
  if (fraction === null || typeof progress !== 'string' || !progress.trim() ||
      (data.document != null && data.document !== local.fingerprint))
    throw new SyncError(localize('服务器上的书籍进度无效。', 'The remote reading position is invalid.'));
  const page = /^[1-9]\d*$/.test(progress) ? Number(progress) : null;
  if (local.format === 'pdf' && (!Number.isSafeInteger(page) || page > local.pageCount))
    throw new SyncError(localize('服务器页码超出了这份 PDF 的范围。', 'The remote page is outside this PDF.'));
  const device = typeof data.device === 'string'
    ? data.device.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 60) : '';
  const timestamp = typeof data.timestamp === 'string' && /^\d+$/.test(data.timestamp)
    ? Number(data.timestamp) : data.timestamp;
  return {
    progress,
    fraction,
    page,
    device,
    deviceId: typeof data.device_id === 'string' ? data.device_id : null,
    timestamp: Number.isSafeInteger(timestamp) && timestamp > 0 && timestamp <= 253402300799
      ? timestamp : null,
  };
}

async function pullPosition(remote, local, precise) {
  if (local.format === 'pdf') return {page: remote.page};
  if (precise && isXPointer(remote.progress)) {
    const position = await modu.reading.epubPosition({
      revision: local.revision, xpointer: remote.progress,
    });
    if (typeof position?.cfi === 'string' && /^epubcfi\(.+\)$/.test(position.cfi))
      return {cfi: position.cfi};
  }
  return {percentage: remote.fraction};
}

async function savedDeviceId() {
  const {text} = await modu.storage.read({name: 'device.json'});
  let saved;
  try { saved = JSON.parse(text); } catch (_) {}
  if (saved && typeof saved.id === 'string' && /^[a-f0-9]{32}$/.test(saved.id)) return saved.id;
  return null;
}

async function getDeviceId() {
  const saved = await savedDeviceId();
  if (saved) return saved;
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  await modu.storage.write({name: 'device.json', text: JSON.stringify({id})});
  return id;
}

function remoteLabel(remote, format) {
  const position = format === 'pdf' ? pageLabel(remote.page) : percentLabel(remote.fraction);
  return (remote.device || localize('其他设备', 'Other device')) + ' · ' + position;
}
const pageLabel = page => localize('第 ' + page + ' 页', 'Page ' + page);
const localChanged = localize('本机位置已变更，请重新同步。', 'Your local position changed. Sync again.');

const action = input.actionId;
const autoPull = action === 'auto-pull';
if (autoPull && input.settings?.auto_pull_on_open !== true) return result('');
if (!['auto-pull', 'test-connection', 'pull', 'push'].includes(action)) throw new Error('Unknown KOSync action');

const required = ['net:http', 'net:request'];
if (action !== 'test-connection') required.push('reading:position-read');
if (action === 'pull' || action === 'push') required.push('ui:dialog');
if (action === 'pull' || autoPull) required.push('reading:position-write');
const {granted} = await modu.permissions.status();
const missing = required.filter(capability => !granted.includes(capability));
if (missing.length) {
  if (autoPull) return result('');
  const allowed = await modu.permissions.request({
    capabilities: missing,
    reason: action === 'test-connection'
      ? localize('验证 KOSync 服务器和账号。', 'Check your KOSync server and account.')
      : localize('连接你设置的 KOSync 服务器，同步当前书籍的进度。',
        'Connect to your KOSync server to sync the open book.'),
  });
  if (!missing.every(capability => allowed.granted.includes(capability)))
    return result(localize('请在插件详情开启同步所需的权限。', 'Enable the sync permissions in the plugin settings.'));
}

try {
  if (action === 'test-connection') {
    const data = objectResponse(await request('GET', '/users/auth'));
    return result(data.authorized === 'OK' ? localize('连接成功。', 'Connected.')
      : localize('请检查 KOSync 服务器地址。', 'Check your KOSync server URL.'));
  }

  const local = await modu.reading.position();
  if (local.private === true) return result(localize('私密书籍仅保存在本机。', 'Private books stay on this device.'));
  if (!['pdf', 'epub'].includes(local.format)) return result(localize('请打开 PDF 或 EPUB。', 'Open a PDF or EPUB.'));
  if (!/^[a-f0-9]{32}$/.test(local.fingerprint) || typeof local.revision !== 'string' ||
      percentage(local.percentage) === null)
    return result(localize('当前书籍的阅读位置无法同步。', 'This reading position cannot be synced.'));
  if (local.format === 'pdf' && (!Number.isSafeInteger(local.page) || local.page < 1 ||
      !Number.isSafeInteger(local.pageCount) || local.page > local.pageCount))
    return result(localize('当前 PDF 页码无法同步。', 'This PDF page cannot be synced.'));

  const epub = local.format === 'epub';
  let precise = epub && granted.includes(epubPermission);
  if (epub && !precise && !autoPull) {
    const allowed = await modu.permissions.request({
      capabilities: [epubPermission],
      reason: localize('与 KOReader 同步 EPUB 的准确位置。', 'Sync exact EPUB positions with KOReader.'),
    });
    precise = allowed.granted.includes(epubPermission);
  }
  let upload;
  if (action === 'push') {
    if (epub) {
      if (!precise)
        return result(localize('上传 EPUB 进度需要精确定位权限。', 'Allow exact EPUB positions to upload progress.'));
      upload = (await modu.reading.epubPosition({revision: local.revision}))?.xpointer;
      if (!isXPointer(upload))
        return result(localize('当前 EPUB 位置无法精确同步。', 'This EPUB position cannot be synced exactly.'));
    } else {
      upload = String(local.page);
    }
  }

  const path = '/syncs/progress/' + local.fingerprint;
  const remote = await remotePosition(path, local);
  if (autoPull) {
    if (!remote?.timestamp || !Number.isSafeInteger(local.updatedAtMs) || local.updatedAtMs < 0 ||
        remote.timestamp * 1000 <= local.updatedAtMs || remote.timestamp * 1000 > Date.now() ||
        (remote.deviceId && remote.deviceId === await savedDeviceId())) return result('');
    const target = await pullPosition(remote, local, precise);
    const unchanged = epub
      ? (target.cfi ? target.cfi === local.position : target.percentage === local.percentage)
      : target.page === local.page;
    if (unchanged) return result('');
    await modu.reading.applyPosition({revision: local.revision, ...target});
    return result('');
  }
  if (!remote && action === 'pull')
    return result(localize('服务器还没有这本书的进度。', 'The server has no reading position for this book.'));
  if (remote && (!epub && remote.page === local.page || action === 'push' && remote.progress === upload))
    return result(localize('本机和服务器位置一致。', 'Both devices are at the same position.'));

  const target = action === 'pull' ? await pullPosition(remote, local, precise) : null;
  const here = local.format === 'pdf' ? pageLabel(local.page) : percentLabel(local.percentage);
  const there = remote ? remoteLabel(remote, local.format) : localize('暂无进度', 'No position yet');
  const compare = localize('本机', 'This device') + ' · ' + here + '\n' + localize('服务器', 'Server') + ' · ' + there;
  const description = action === 'push' ? localize('上传本机进度？', 'Upload your current position?')
    : target.cfi ? localize('跳到服务器记录的原文位置？', 'Go to the exact remote location?')
      : epub ? localize('按远端百分比跳转？位置可能略有偏差。', 'Jump to the approximate remote position?')
        : localize('跳到服务器记录的页码？', 'Go to the remote page?');
  const {confirmed} = await modu.ui.confirm({title, message: compare + '\n\n' + description});
  if (!confirmed) return result('');

  const deviceId = action === 'push' ? await getDeviceId() : null;
  if (JSON.stringify(remote) !== JSON.stringify(await remotePosition(path, local)))
    return result(localize('服务器进度刚刚变更，请重新同步。', 'The remote position changed. Sync again.'));

  if (action === 'pull') {
    const applied = await modu.reading.applyPosition({revision: local.revision, ...target});
    return result(applied.applied ? localize('已跳转到同步位置。', 'Jumped to the synced position.') : localChanged);
  }

  const current = await modu.reading.position();
  if (current.private === true || current.fingerprint !== local.fingerprint || current.revision !== local.revision ||
      (epub ? current.position !== local.position : current.page !== local.page))
    return result(localChanged);
  await request('PUT', '/syncs/progress', {
    document: local.fingerprint,
    progress: upload,
    percentage: epub ? percentage(local.percentage) : local.page / local.pageCount,
    device: 'Modu',
    device_id: deviceId,
  });
  return result(localize('进度已上传。', 'Progress uploaded.'));
} catch (error) {
  if (error instanceof SyncError) return result(error.message);
  const code = error && error.moduCode;
  if (code === 'stale') return result(localChanged);
  if (code === 'configuration') return result(localize('请检查插件设置中的服务器地址、用户名和密码。',
    'Check your server URL, username and password in the plugin settings.'));
  if (code === 'network') return result(localize('无法连接 KOSync 服务器。', 'Could not reach the KOSync server.'));
  if (code === 'timeout') return result(localize('KOSync 服务器响应超时。', 'The KOSync server timed out.'));
  throw error;
}
