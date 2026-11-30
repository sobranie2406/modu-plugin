const locale = typeof input.locale === 'string' ? input.locale
  : typeof navigator === 'object' ? navigator.language : 'zh';
const t = (zh, en) => /^zh(?:[-_]|$)/i.test(locale) ? zh : en;
const title = t('月读 WebDAV 导入', 'Moon+ WebDAV import');
const result = text => ({title, text});

const basename = path => path.slice(path.lastIndexOf('/') + 1);
const supported = /\.(epub|pdf|mobi|azw3|fb2|txt|md|markdown|umd)$/i;
const controls = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g;
const clean = (value, limit) => typeof value === 'string'
  ? value.replace(controls, ' ').trim().slice(0, limit) : '';
const validPath = value => typeof value === 'string' && value.length <= 1024 &&
  !/[\\:\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value) &&
  value.split('/').every(part => part && !/^[. ]|[. ]$/.test(part));

const maxTextLength = 256 * 1024;
const maxReadingTimes = 128;
const maxTimestamp = 253402300799999;
const clockToleranceMs = 5 * 60 * 1000;
const basenameKey = path => basename(path).normalize('NFC').toLowerCase();

class ImportError extends Error {}

function timestamp(value) {
  const integer = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(integer) || integer < 1) return 0;
  const milliseconds = integer < 1000000000000 ? integer * 1000 : integer;
  return milliseconds <= maxTimestamp ? milliseconds : 0;
}

async function read(kind, path) {
  const parts = [];
  let offset = 0;
  for (;;) {
    const page = await modu.library.moonplusRead({
      kind, ...(path === undefined ? {} : {path}), offset,
    });
    if (page?.status === 'configuration')
      throw new ImportError(t('请先在插件详情填写 WebDAV 地址和登录信息。', 'Configure the WebDAV address and credentials in the plugin settings.'));
    if (page?.status === 'too-large')
      throw new ImportError(t('月读文件过大。', 'The Moon+ file is too large.'));
    if (typeof page?.text !== 'string' || page.text.length > 8000 ||
        offset + page.text.length > maxTextLength)
      throw new ImportError(t('月读返回的数据无效。', 'Moon+ returned invalid data.'));
    parts.push(page.text);
    if (page.nextOffset == null) return parts.join('');
    if (!page.text || page.nextOffset !== offset + page.text.length)
      throw new ImportError(t('月读返回的数据不完整。', 'Moon+ returned incomplete data.'));
    offset = page.nextOffset;
  }
}

function readArray(raw) {
  const data = JSON.parse(raw.replace(/^\uFEFF/, ''));
  if (!Array.isArray(data)) throw new TypeError('Expected a Moon+ array');
  return data;
}

function parseBooks(raw) {
  const paths = new Map();
  for (const entry of readArray(raw)) {
    const path = entry?.filename;
    if (!validPath(path) || !supported.test(path)) continue;
    paths.set(path, {
      path,
      title: clean(entry.bookName, 200) || basename(path).slice(0, 200),
      author: clean(entry.author, 200),
    });
  }
  return [...paths.values()];
}

async function chooseBook(books) {
  const pageSize = 24;
  const pageCount = Math.ceil(books.length / pageSize);
  const previous = t('上一页', 'Previous page');
  const next = t('下一页', 'Next page');
  let page = 0;
  for (;;) {
    const start = page * pageSize;
    const options = books.slice(start, start + pageSize).map((book, index) => {
      const name = book.author ? book.title + ' · ' + book.author : book.title;
      return (start + index + 1) + '. ' + name.slice(0, 70) + '\n' + book.path.slice(-118);
    });
    const booksOnPage = options.length;
    if (page > 0) options.push(previous);
    if (page + 1 < pageCount) options.push(next);
    const selection = await modu.ui.select({
      title: t('选择要导入的书籍', 'Choose a book to import') + ' (' + (page + 1) + '/' + pageCount + ')',
      options,
    });
    if (selection?.selected === previous && page > 0) {
      page--;
      continue;
    }
    if (selection?.selected === next && page + 1 < pageCount) {
      page++;
      continue;
    }
    const index = options.indexOf(selection?.selected);
    return index >= 0 && index < booksOnPage ? books[start + index] : null;
  }
}

function parseProgress(raw) {
  const match = /^\s*(?:\{\s*(\d+)\s*\}|(\d+))\s*\*\s*(\d+)\s*(?:@\s*(\d+)\s*#\s*(\d+)\s*)?:\s*(\d+(?:\.\d+)?)\s*%\s*$/.exec(raw);
  if (!match) return undefined;
  const updatedAtMs = timestamp(match[1] ?? match[2]);
  const chapterIndex = Number(match[3]);
  const volume = Number(match[4] ?? 0);
  const offset = match[5] === undefined ? undefined : Number(match[5]);
  const fraction = Number(match[6]) / 100;
  if (!updatedAtMs || updatedAtMs > Date.now() + clockToleranceMs ||
      !Number.isSafeInteger(chapterIndex) ||
      !Number.isSafeInteger(volume) ||
      (offset !== undefined && !Number.isSafeInteger(offset)) || fraction > 1)
    return undefined;
  return {updatedAtMs, chapterIndex, volume, ...(offset === undefined ? {} : {offset}), fraction};
}

function parseStatistics(raw, path, uniqueBasename) {
  const hourMs = 3600000;
  const hourOf = timestamp => Math.floor(timestamp / hourMs) * hourMs;
  const latest = Date.now() + clockToleranceMs;
  const devices = new Map();
  for (const row of readArray(raw)) {
    const filename = row?.filename;
    if (filename !== path && !(uniqueBasename && filename === basename(path))) continue;
    const startedAtMs = timestamp(row.start_time);
    const seconds = Number(row.duration);
    if (!startedAtMs || !Number.isSafeInteger(seconds) || seconds < 1 || seconds > 86400)
      continue;
    const rollup = Number(row.event_count) > 0;
    const updatedAtMs = rollup ? Math.max(startedAtMs, timestamp(row.last_time)) : startedAtMs;
    if (updatedAtMs > latest) continue;
    // A rollup spanning UTC hours cannot be safely allocated to the same
    // buckets as its original page events.
    if (rollup && hourOf(startedAtMs) !== hourOf(updatedAtMs)) continue;
    const device = clean(row.device_id, 120);
    // Older Modu builds exported their own statistics under this device prefix.
    if (device.startsWith('modu-')) continue;
    const events = devices.get(device) ?? new Map();
    const duplicate = events.get(startedAtMs);
    // Legacy and per-device layouts can both include the same event.
    if (!duplicate || updatedAtMs > duplicate.updatedAtMs ||
        (updatedAtMs === duplicate.updatedAtMs && seconds > duplicate.seconds))
      events.set(startedAtMs, {startedAtMs, seconds, updatedAtMs, rollup});
    devices.set(device, events);
  }
  const times = new Map();
  for (const events of devices.values()) {
    let coveredUntil = 0;
    for (const event of [...events.values()].sort((a, b) => a.startedAtMs - b.startedAtMs)) {
      const {startedAtMs, seconds, updatedAtMs, rollup} = event;
      if (startedAtMs <= coveredUntil) continue;
      if (rollup) coveredUntil = updatedAtMs;
      const simultaneous = times.get(startedAtMs);
      if (!simultaneous || seconds > simultaneous.seconds)
        times.set(startedAtMs, {startedAtMs, seconds, updatedAtMs});
    }
  }
  // Moon+ replaces old page events with hourly totals. Use the hour as the
  // import identity from the start so the later total updates the same row.
  const hours = new Map();
  for (const {startedAtMs, seconds, updatedAtMs} of times.values()) {
    const start = hourOf(startedAtMs);
    if (start <= 0) continue;
    const prior = hours.get(start);
    hours.set(start, {
      startedAtMs: start,
      seconds: (prior?.seconds ?? 0) + seconds,
      updatedAtMs: Math.max(prior?.updatedAtMs ?? 0, updatedAtMs),
    });
  }
  return [...hours.values()].sort((a, b) => a.startedAtMs - b.startedAtMs);
}

function countNotes(raw) {
  const data = JSON.parse(raw.replace(/^\uFEFF/, ''));
  if (!data || Array.isArray(data) || typeof data !== 'object')
    throw new TypeError('Expected Moon+ notes by device');
  return Object.values(data).reduce((count, annotations) => count +
    (Array.isArray(annotations) ? annotations.filter(note => note && typeof note === 'object' &&
      !Array.isArray(note) && note.deleted !== true).length : 0), 0);
}

try {
  const required = ['library:moonplus-import', 'ui:dialog'];
  const {granted} = await modu.permissions.status();
  const missing = required.filter(capability => !granted.includes(capability));
  if (missing.length) {
    const consent = await modu.permissions.request({
      capabilities: missing,
      reason: t('读取月读书库，并选择要导入的书。', 'Read the Moon+ catalog and choose a book to import.'),
    });
    if (!missing.every(capability => consent.granted.includes(capability)))
      return result(t('请授权月读导入和弹窗。', 'Allow Moon+ import and dialogs to continue.'));
  }
  const index = await read('index');
  if (!index.trim()) return result(t('找不到月读书目。请检查插件里填写的 WebDAV 目录。',
    'Moon+ catalog not found. Check the WebDAV directory in the plugin settings.'));
  let books;
  try { books = parseBooks(index); } catch (_) {
    return result(t('无法读取月读书目。', 'The Moon+ catalog could not be read.'));
  }
  if (!books.length) return result(t('月读书目里没有支持的书籍。', 'No supported books in the Moon+ catalog.'));
  const book = await chooseBook(books);
  if (!book) return result(t('已取消。', 'Cancelled.'));
  const uniqueBasename = !books.some(other => other.path !== book.path &&
    basenameKey(other.path) === basenameKey(book.path));

  let skippedSidecar = false;
  async function optional(kind, decode, fallback) {
    try {
      const raw = await read(kind, book.path);
      return raw.trim() ? decode(raw) : fallback;
    } catch (error) {
      if (['cancelled', 'denied', 'permission'].includes(error?.code)) throw error;
      skippedSidecar = true;
      return fallback;
    }
  }

  const progress = uniqueBasename
    ? await optional('progress', raw => {
      const decoded = parseProgress(raw);
      if (!decoded) throw new TypeError('Invalid Moon+ position');
      return decoded;
    }, undefined) : undefined;
  const notes = uniqueBasename ? await optional('notes', countNotes, 0) : 0;
  const times = await optional('stats', raw => parseStatistics(raw, book.path, uniqueBasename), []);
  const imported = await modu.library.moonplusImport({
    ...book, ...(progress === undefined ? {} : {progress}), readingTimes: times.slice(-maxReadingTimes),
  });
  if (imported?.status === 'cancelled') return result(t('已取消。', 'Cancelled.'));
  let message;
  if (imported?.status === 'imported') message = t('已导入书籍。', 'Book imported.');
  else if (imported?.status === 'updated') message = t('已更新阅读记录。', 'Reading history updated.');
  else if (imported?.status === 'unchanged') message = t('书籍已在书库中。', 'The book is already in your library.');
  else message = t('导入失败。请检查书籍是否仍在远程书库。', 'Import failed. Check that the book is still available in the remote library.');
  if (notes) message += '\n' + t('月读笔记 ' + notes + ' 条，暂未导入。', notes + ' Moon+ notes were left in the source library.');
  if (!uniqueBasename) message += '\n' + t('远端有同名文件，已跳过进度和笔记。',
    'The source contains another file with the same name. Progress and notes were skipped.');
  if (skippedSidecar) message += '\n' + t('部分月读记录无法读取。', 'Some Moon+ records could not be read.');
  if (times.length > maxReadingTimes) message += '\n' + t('已选取最近 ' + maxReadingTimes + ' 个小时的阅读记录。',
    'The most recent ' + maxReadingTimes + ' hours with reading activity were selected.');
  return result(message);
} catch (error) {
  if (error instanceof ImportError) return result(error.message);
  throw error;
}
