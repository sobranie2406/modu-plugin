// Ask for anything this package declares but the device has not granted yet.
// Grants start denied, so without this the first run always fails with a bare
// "could not run" and the reader has to find the permission page themselves.
async function ensurePermissions(capabilities, reason) {
  var status = await modu.permissions.status();
  var granted = (status && status.granted) || [];
  var missing = [];
  for (var i = 0; i < capabilities.length; i++) {
    if (granted.indexOf(capabilities[i]) < 0) missing.push(capabilities[i]);
  }
  if (missing.length === 0) return true;
  var answer = await modu.permissions.request({
    capabilities: missing,
    reason: reason
  });
  return !!answer && Array.isArray(answer.granted) && answer.granted.length > 0;
}

// 视角提示：读出当前章节，找出视角分隔行，把章节切成若干区间交给宿主渲染。
// 宿主按字符偏移查表，所以翻页、改字号、横竖排都不会让标签错位。
//
// 只做纯文本识别，不调用模型：分隔符是排版约定，正则就够。

var PUNCTUATION = /[。！？，、；：！？\u2026\u2014「」『』“”]/;
var WINDOW = 12000;

// 判断「名字◆小标题」这种写法里，这一行是否真的像一条分隔行。
// 正文里也常出现单个 ◆（例如「他说◆这个符号不是转折」），
// 所以要额外排除：超过一个分隔符、带句读、两侧过长。
function looksLikeNameOnly(text) {
  var markers = 0;
  for (var i = 0; i < text.length; i++) {
    var ch = text.charAt(i);
    if (ch === "\u25c6" || ch === "\u25c7") markers++;
  }
  return markers === 1;
}

function cleanName(raw) {
  var name = String(raw == null ? "" : raw).replace(/[\u25c6\u25c7\s]/g, " ").trim();
  name = name.replace(/\s+/g, " ");
  if (!name) return "";
  if (PUNCTUATION.test(name)) return "";
  if (name.length > 24) return "";
  return name;
}

async function readChapter(from) {
  // 12000 是宿主单次返回上限，超过会被拒绝而不是截断。
  return await modu.books.segments({ from: from || 0, maxCharacters: WINDOW });
}

function collectCuts(text, pattern, base) {
  var cuts = [];
  var match;
  pattern.lastIndex = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match[0].length === 0) {
      pattern.lastIndex++;
      continue;
    }
    var name = cleanName(match[1] || match[2]);
    if (!name) continue;
    if (!match[1] && !looksLikeNameOnly(match[0])) continue;
    cuts.push({ at: base + match.index, name: name });
    if (cuts.length >= 200) break;
  }
  return cuts;
}

function badge(from, to, name, prefix) {
  return {
    from: from,
    to: to,
    kind: "badge",
    label: { "zh-CN": prefix + name, en: name }
  };
}

function rule(at, name, prefix) {
  return {
    from: at,
    to: at,
    kind: "rule",
    label: { "zh-CN": prefix + name, en: name }
  };
}

function buildMarks(cuts, textEnd, prefix, showRule, windowStart) {
  var marks = [];
  // 只有从章节开头读起时才知道第一处分隔符之前是谁的视角；
  // 窗口从中间开始时，给开头编一个名字是错的。
  if (windowStart === 0 && cuts[0].at > 0) {
    marks.push(badge(0, cuts[0].at, "开场", prefix));
  }
  for (var i = 0; i < cuts.length; i++) {
    var from = cuts[i].at;
    var to = i + 1 < cuts.length ? cuts[i + 1].at : textEnd;
    marks.push(badge(from, to, cuts[i].name, prefix));
    if (showRule && i > 0) marks.push(rule(from, cuts[i].name, prefix));
  }
  return marks;
}

var allowed = await ensurePermissions(
    ["book:content", "reader:marks", "reading:position-read"],
    "视角提示需要读取本章正文，并在阅读界面显示标注。");
if (!allowed) {
  return { title: "视角提示", text: "需要读取正文与显示标注的权限。" };
}

var settings = input.settings || {};
var prefix = typeof settings.prefix === "string" ? settings.prefix : "视角 · ";
var showRule = settings.show_rule !== false;
var auto = input.actionId === "auto-perspective";

var pattern;
try {
  pattern = new RegExp(settings.divider_pattern || "", "gm");
} catch (_) {
  return { title: "视角提示", text: "分隔符正则无效，请在插件设置里检查。" };
}
if (pattern.test("")) {
  return { title: "视角提示", text: "分隔符正则不能匹配空字符串。" };
}
pattern.lastIndex = 0;

// 章节往往长于一次能读回的上限。从读者当前位置附近取窗口，
// 否则后面的页面永远落在分析范围之外，标签就不显示。
var here = null;
try {
  var located = await modu.reading.locate();
  if (located && typeof located.characterOffset === "number" &&
      isFinite(located.characterOffset)) {
    here = Math.floor(located.characterOffset);
  }
} catch (_) {
  // 量不到位置时退回章节开头。
}
var windowStart = here !== null && here > 2000 ? here - 2000 : 0;

var segments;
try {
  segments = await readChapter(windowStart);
} catch (error) {
  var code = error && typeof error.moduCode === "string" ? error.moduCode : "unknown";
  return { title: "视角提示", text: "这本书暂时读不到正文（" + code + "）。" };
}

var text = typeof segments.text === "string" ? segments.text : "";
var base = typeof segments.offsetBase === "number" ? segments.offsetBase : 0;
if (!text) return { title: "视角提示", text: "本章没有可分析的正文字。" };

var cuts = collectCuts(text, pattern, base);
var windowEnd = base + text.length;
// 窗口里第一个分隔符可能出现在读者位置之后，那段就没有区间。
// 向前再取，直到找出一条覆盖当前位置的分隔符。
var backfill = 0;
while (here !== null && base > 0 && backfill < 3 &&
       (cuts.length === 0 || cuts[0].at > here)) {
  backfill++;
  var backFrom = Math.max(0, base - WINDOW);
  var older;
  try {
    older = await readChapter(backFrom);
  } catch (_) {
    break;
  }
  var olderText = typeof older.text === "string" ? older.text : "";
  var olderBase = typeof older.offsetBase === "number" ? older.offsetBase : 0;
  if (!olderText || olderBase >= base) break;
  cuts = collectCuts(olderText, pattern, olderBase).concat(cuts);
  base = olderBase;
  if (olderBase === 0) break;
}

if (cuts.length === 0) {
  return {
    title: "视角提示",
    text: auto ? "" : "本章没有找到视角分隔符。可以在插件设置里调整正则。"
  };
}

var marks = buildMarks(cuts, windowEnd, prefix, showRule, base);
// 与章节文本长度绑定，而不是阅读位置：位置每次翻页都变，
// 用位置当修订号会让标注表被反复丢弃。
var revision = "seg-" + segments.href.length + "-" + windowEnd;

// 外观是受控提示，不是样式：宿主会夹取范围，颜色、字体和位置仍由宿主决定。
var labelSize = Number(settings.label_size);
if (!isFinite(labelSize) || labelSize <= 0) labelSize = 11;
var labelAlpha = Number(settings.label_alpha);
if (!isFinite(labelAlpha) || labelAlpha <= 0) labelAlpha = 85;

await modu.reader.publishMarks({
  href: segments.href,
  revision: revision,
  marks: marks,
  style: { size: labelSize, alpha: labelAlpha / 100 }
});

if (auto) {
  // 自动运行没有地方展示面板，每章弹一次窗比不提示更糟。
  return { title: "", text: "" };
}

var names = [];
for (var n = 0; n < cuts.length && n < 6; n++) {
  if (names.indexOf(cuts[n].name) < 0) names.push(cuts[n].name);
}
var summary = "本章共 " + cuts.length + " 处视角切换。";
if (names.length) summary += "\n出现：" + names.join("、");
return {
  title: "视角提示 · 本章",
  text: summary + "\n\n标注已显示在页眉第二行，翻页时自动跟着段落变化。"
};
