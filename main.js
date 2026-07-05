const { entrypoints } = require("uxp");
const ppro = require("premierepro");

let initialized = false;
let logEl = null;
let locations = []; // [{ time: Date | null, name: string }]

function log(msg) {
  if (!logEl) logEl = document.getElementById("log");
  if (!logEl) return;
  logEl.textContent += `${msg}\n`;
  logEl.scrollTop = logEl.scrollHeight;
}

function clearLog() {
  if (!logEl) logEl = document.getElementById("log");
  if (logEl) logEl.textContent = "";
}

function getConfig() {
  return {
    photoDurationSec: Number(document.getElementById("photoDuration").value || 3),
    transitionDurationSec: Number(document.getElementById("transitionDuration").value || 0.2),
    textTrackIndex1Based: 2,
    audioTrackIndex1Based: 2,
    mogrtRelPath: "../template/birdinfo.mogrt",
    shutterRelPath: "../template/shutter.wav",
  };
}

function formatDateTimeShort(d) {
  if (!d) return "";
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const dy = String(d.getDate()).padStart(2, "0");
  const h = String(d.getHours()).padStart(2, "0");
  const m = String(d.getMinutes()).padStart(2, "0");
  return `${y}-${mo}-${dy} ${h}:${m}`;
}

// Parse one textarea line into a location entry. Supported forms:
//   "2026/5/10 12:05 xxx地点"   — full datetime + name
//   "12:05 xxx地点"              — time-only + name (date defaults to today)
//   "2026/5/10 xxx地点"          — date only (00:00) + name
//   "xxx地点"                    — no time, treated as initial/default
// Returns { ok: true, time: Date|null, isTimeOnly: bool, name: string }
// or { ok: false, error: string }.
function parseLocationLine(line) {
  const s = (line || "").trim();
  if (!s) return { ok: false, error: "空行" };
  // Full datetime + name
  let m = s.match(/^(\d{4})[/\-](\d{1,2})[/\-](\d{1,2})\s+(\d{1,2}):(\d{2})\s+(.+)$/);
  if (m) {
    const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0);
    if (isNaN(d.getTime())) return { ok: false, error: "日期无效" };
    return { ok: true, time: d, isTimeOnly: false, name: m[6].trim() };
  }
  // Date only + name
  m = s.match(/^(\d{4})[/\-](\d{1,2})[/\-](\d{1,2})\s+(.+)$/);
  if (m) {
    const d = new Date(+m[1], +m[2] - 1, +m[3], 0, 0, 0);
    if (isNaN(d.getTime())) return { ok: false, error: "日期无效" };
    return { ok: true, time: d, isTimeOnly: false, name: m[4].trim() };
  }
  // Time-only + name
  m = s.match(/^(\d{1,2}):(\d{2})\s+(.+)$/);
  if (m) {
    const h = +m[1], mm = +m[2];
    if (h > 23 || mm > 59) return { ok: false, error: "时间超出范围" };
    const d = new Date();
    d.setHours(h, mm, 0, 0);
    return { ok: true, time: d, isTimeOnly: true, name: m[3].trim() };
  }
  // No leading time → entire line is location name (initial/default)
  return { ok: true, time: null, isTimeOnly: false, name: s };
}

function displayLocationTime(entry) {
  if (entry.time === null) return "(起始)";
  if (entry.isTimeOnly) {
    const h = String(entry.time.getHours()).padStart(2, "0");
    const m = String(entry.time.getMinutes()).padStart(2, "0");
    return `${h}:${m}`;
  }
  return formatDateTimeShort(entry.time);
}

function sortLocations() {
  // For display: initial (null) first, then by representative time.
  // Time-only entries use today's date for sorting; full datetime uses its own.
  const today = new Date();
  const keyOf = (loc) => {
    if (loc.time === null) return -Infinity;
    if (loc.isTimeOnly) {
      return new Date(today.getFullYear(), today.getMonth(), today.getDate(),
                      loc.time.getHours(), loc.time.getMinutes()).getTime();
    }
    return loc.time.getTime();
  };
  locations.sort((a, b) => keyOf(a) - keyOf(b));
}

function effectiveMomentFor(loc, photoTime) {
  if (loc.time === null) return null;
  if (loc.isTimeOnly) {
    const eff = new Date(photoTime);
    eff.setHours(loc.time.getHours(), loc.time.getMinutes(), 0, 0);
    return eff;
  }
  return loc.time;
}

function getLocationForTime(photoTime) {
  if (locations.length === 0) return "";
  if (!photoTime) return locations[0].name;
  const normalized = locations.map(loc => ({
    loc,
    eff: effectiveMomentFor(loc, photoTime),
  }));
  normalized.sort((a, b) => {
    if (a.eff === null && b.eff === null) return 0;
    if (a.eff === null) return -1;
    if (b.eff === null) return 1;
    return a.eff - b.eff;
  });
  let chosen = null;
  for (const item of normalized) {
    if (item.eff === null) { chosen = item.loc; continue; }
    if (photoTime >= item.eff) chosen = item.loc;
    else break;
  }
  return (chosen || normalized[0].loc).name;
}

function resolveRelativeToProject(projectPath, relativePath) {
  const sep = projectPath.includes("\\") && !projectPath.includes("/") ? "\\" : "/";
  const parts = projectPath.split(sep);
  parts.pop();
  const relParts = relativePath.replace(/\\/g, "/").split("/");
  for (const p of relParts) {
    if (p === "" || p === ".") continue;
    if (p === "..") parts.pop();
    else parts.push(p);
  }
  return parts.join(sep);
}

async function getProjectPathOrThrow(project) {
  const p = project.path;
  if (!p) throw new Error("当前项目未保存，无法推导相对路径。请先保存 .prproj。");
  return p;
}

function makeTickFromSeconds(sec) {
  if (typeof ppro.TickTime?.createWithSeconds === "function") {
    return ppro.TickTime.createWithSeconds(sec);
  }
  if (typeof ppro.TickTime === "function") {
    const tick = new ppro.TickTime();
    if (typeof tick.setSeconds === "function") {
      tick.setSeconds(sec);
      return tick;
    }
  }
  throw new Error("当前 SDK 中未找到可用的 TickTime 秒数构造方法。请按本机 SDK 微调 makeTickFromSeconds().");
}

async function tickToSeconds(tick) {
  if (typeof tick.seconds === "number") return tick.seconds;
  if (typeof tick.getSeconds === "function") return await tick.getSeconds();
  throw new Error("无法把 TickTime 转成秒；请按本机 SDK 调整 tickToSeconds()。");
}

async function getActiveSequenceOrThrow() {
  const project = await ppro.Project.getActiveProject();
  if (!project) throw new Error("没有活动项目。");
  const sequence = await project.getActiveSequence();
  if (!sequence) throw new Error("没有活动 Sequence。");
  return { project, sequence };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Run one edit transaction the way Premiere's UXP API actually requires.
//
// `TrackItem.create*Action` / `param.createSetValueAction` throw "The script
// object is no longer valid." unless the transaction runs inside
// `project.lockedAccess()` with a FULLY SYNCHRONOUS callback — otherwise
// background rendering activity mutates the model mid-callback and invalidates
// the handles. (Async reads like getStartTime are unaffected, which is why
// collection works but the first edit fails.) Ref: Adobe CC Developer Forums.
//
// `buildActions` is called INSIDE the locked, synchronous transaction and must
// return an array of freshly-created action objects (create them there; never
// await inside). Even with the lock, heavy rendering can still cause transient
// "no longer valid" failures, so we retry a few times with backoff.
async function withLockedTransaction(project, name, buildActions) {
  const attempts = 5;
  let lastErr;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const doTx = () => project.executeTransaction((compoundAction) => {
        const actions = buildActions() || [];
        for (const a of actions) if (a) compoundAction.addAction(a);
      }, name);
      if (typeof project.lockedAccess === "function") {
        await project.lockedAccess(doTx);
      } else {
        await doTx();
      }
      return;
    } catch (e) {
      lastErr = e;
      const msg = (e && e.message) ? e.message : String(e);
      if (attempt >= attempts || !/no longer valid/i.test(msg)) throw e;
      await sleep(150 * attempt);
    }
  }
  throw lastErr;
}

// Convenience: run a single-edit transaction, re-fetching a fresh Project first.
async function executeEdit(name, buildActions) {
  const project = await ppro.Project.getActiveProject();
  if (!project) throw new Error("无法获取活动项目（executeEdit）。");
  await withLockedTransaction(project, name, buildActions);
}

async function getVideoTrackItems(sequence, trackIndex0) {
  const track = await sequence.getVideoTrack(trackIndex0);
  return track.getTrackItems(ppro.Constants.TrackItemType.CLIP, false);
}

async function getAudioTrackItems(sequence, trackIndex0) {
  const track = await sequence.getAudioTrack(trackIndex0);
  return track.getTrackItems(ppro.Constants.TrackItemType.CLIP, false);
}

const IMAGE_EXTS = [".jpg", ".jpeg", ".png", ".tif", ".tiff", ".bmp", ".webp", ".heic"];

// ====================================================================
// ZIP / DEFLATE / UTF-16 helpers (for .mogrt placeholder replacement)
// ====================================================================

const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) {
    crc = (crc >>> 8) ^ CRC32_TABLE[(crc ^ bytes[i]) & 0xFF];
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function encUtf16Le(str) {
  const out = new Uint8Array(str.length * 2);
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    out[2 * i] = c & 0xFF;
    out[2 * i + 1] = (c >> 8) & 0xFF;
  }
  return out;
}

function encUtf16Be(str) {
  const out = new Uint8Array(str.length * 2);
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    out[2 * i] = (c >> 8) & 0xFF;
    out[2 * i + 1] = c & 0xFF;
  }
  return out;
}

function findBytes(hay, needle, from = 0) {
  outer: for (let i = from; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (hay[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function concatUint8(chunks) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let p = 0;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}

const DEFLATE_LEN_BASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
const DEFLATE_LEN_EXTRA = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
const DEFLATE_DIST_BASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
const DEFLATE_DIST_EXTRA = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
const DEFLATE_CLEN_ORDER = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];

function buildHuffDecoder(codeLens) {
  let maxBits = 0;
  for (const l of codeLens) if (l > maxBits) maxBits = l;
  if (maxBits === 0) return { maxBits: 0, table: new Map() };
  const counts = new Array(maxBits + 1).fill(0);
  for (const l of codeLens) if (l > 0) counts[l]++;
  const firstCode = new Array(maxBits + 1).fill(0);
  let c = 0;
  for (let b = 1; b <= maxBits; b++) {
    c = (c + counts[b - 1]) << 1;
    firstCode[b] = c;
  }
  const next = firstCode.slice();
  const table = new Map();
  for (let sym = 0; sym < codeLens.length; sym++) {
    const cl = codeLens[sym];
    if (cl > 0) {
      table.set((cl << 16) | next[cl], sym);
      next[cl]++;
    }
  }
  return { maxBits, table };
}

async function inflateRaw(input) {
  let bytePos = 0;
  let bitPos = 0;

  function readBits(n) {
    let r = 0;
    for (let i = 0; i < n; i++) {
      const bit = (input[bytePos] >> bitPos) & 1;
      r |= bit << i;
      bitPos++;
      if (bitPos === 8) { bitPos = 0; bytePos++; }
    }
    return r;
  }
  function alignToByte() {
    if (bitPos !== 0) { bitPos = 0; bytePos++; }
  }

  let output = new Uint8Array(Math.max(1024, input.length * 4));
  let outPos = 0;
  function push(b) {
    if (outPos >= output.length) {
      const nb = new Uint8Array(output.length * 2);
      nb.set(output);
      output = nb;
    }
    output[outPos++] = b;
  }
  function decode(tree) {
    let code = 0;
    for (let b = 1; b <= tree.maxBits; b++) {
      code = (code << 1) | readBits(1);
      const sym = tree.table.get((b << 16) | code);
      if (sym !== undefined) return sym;
    }
    throw new Error("DEFLATE: 解码 Huffman 失败");
  }

  let last = 0;
  while (!last) {
    last = readBits(1);
    const type = readBits(2);
    if (type === 0) {
      alignToByte();
      const len = input[bytePos] | (input[bytePos + 1] << 8);
      bytePos += 4;
      for (let i = 0; i < len; i++) push(input[bytePos++]);
    } else if (type === 1 || type === 2) {
      let litLenTree, distTree;
      if (type === 1) {
        const ll = new Array(288);
        for (let i = 0; i < 144; i++) ll[i] = 8;
        for (let i = 144; i < 256; i++) ll[i] = 9;
        for (let i = 256; i < 280; i++) ll[i] = 7;
        for (let i = 280; i < 288; i++) ll[i] = 8;
        const dl = new Array(30).fill(5);
        litLenTree = buildHuffDecoder(ll);
        distTree = buildHuffDecoder(dl);
      } else {
        const hlit = readBits(5) + 257;
        const hdist = readBits(5) + 1;
        const hclen = readBits(4) + 4;
        const clenLens = new Array(19).fill(0);
        for (let i = 0; i < hclen; i++) clenLens[DEFLATE_CLEN_ORDER[i]] = readBits(3);
        const clenTree = buildHuffDecoder(clenLens);
        const all = [];
        while (all.length < hlit + hdist) {
          const sym = decode(clenTree);
          if (sym < 16) all.push(sym);
          else if (sym === 16) {
            const rep = readBits(2) + 3;
            const prev = all[all.length - 1];
            for (let k = 0; k < rep; k++) all.push(prev);
          } else if (sym === 17) {
            const rep = readBits(3) + 3;
            for (let k = 0; k < rep; k++) all.push(0);
          } else if (sym === 18) {
            const rep = readBits(7) + 11;
            for (let k = 0; k < rep; k++) all.push(0);
          } else throw new Error(`bad clen sym ${sym}`);
        }
        litLenTree = buildHuffDecoder(all.slice(0, hlit));
        distTree = buildHuffDecoder(all.slice(hlit));
      }
      while (true) {
        const sym = decode(litLenTree);
        if (sym < 256) push(sym);
        else if (sym === 256) break;
        else {
          const lc = sym - 257;
          const len = DEFLATE_LEN_BASE[lc] + readBits(DEFLATE_LEN_EXTRA[lc]);
          const ds = decode(distTree);
          const dist = DEFLATE_DIST_BASE[ds] + readBits(DEFLATE_DIST_EXTRA[ds]);
          const src = outPos - dist;
          for (let k = 0; k < len; k++) push(output[src + k]);
        }
      }
    } else throw new Error(`DEFLATE: 非法块类型 ${type}`);
  }
  return output.slice(0, outPos);
}

// deflate: emit as STORED blocks (valid raw DEFLATE, no compression — larger but correct)
async function deflateRaw(input) {
  const MAX = 65535;
  const parts = [];
  const headerBits = [];
  if (input.length === 0) {
    return new Uint8Array([0x01, 0x00, 0x00, 0xFF, 0xFF]);
  }
  let pos = 0;
  while (pos < input.length) {
    const remain = input.length - pos;
    const blockLen = Math.min(remain, MAX);
    const isLast = (pos + blockLen) >= input.length ? 1 : 0;
    // 3-bit header: BFINAL | BTYPE(00)
    const header = isLast;
    parts.push(new Uint8Array([header & 0xFF]));
    // alignToByte: already byte-aligned since we always write blocks as whole byte header
    // LEN, NLEN
    const len = blockLen;
    const nlen = (~len) & 0xFFFF;
    parts.push(new Uint8Array([len & 0xFF, (len >> 8) & 0xFF, nlen & 0xFF, (nlen >> 8) & 0xFF]));
    parts.push(input.subarray(pos, pos + blockLen));
    pos += blockLen;
  }
  return concatUint8(parts);
}

function u16le(b, o) { return (b[o] | (b[o + 1] << 8)) >>> 0; }
function u32le(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }
function wu16le(b, o, v) { b[o] = v & 0xFF; b[o + 1] = (v >> 8) & 0xFF; }
function wu32le(b, o, v) { b[o] = v & 0xFF; b[o + 1] = (v >> 8) & 0xFF; b[o + 2] = (v >> 16) & 0xFF; b[o + 3] = (v >> 24) & 0xFF; }

function utf8Decode(bytes) {
  let s = "";
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    if (b < 0x80) { s += String.fromCharCode(b); i += 1; }
    else if (b < 0xC0) { i += 1; }
    else if (b < 0xE0) { s += String.fromCharCode(((b & 0x1F) << 6) | (bytes[i + 1] & 0x3F)); i += 2; }
    else if (b < 0xF0) { s += String.fromCharCode(((b & 0x0F) << 12) | ((bytes[i + 1] & 0x3F) << 6) | (bytes[i + 2] & 0x3F)); i += 3; }
    else {
      const cp = ((b & 0x07) << 18) | ((bytes[i + 1] & 0x3F) << 12) | ((bytes[i + 2] & 0x3F) << 6) | (bytes[i + 3] & 0x3F);
      const shifted = cp - 0x10000;
      s += String.fromCharCode(0xD800 | (shifted >> 10)) + String.fromCharCode(0xDC00 | (shifted & 0x3FF));
      i += 4;
    }
  }
  return s;
}

function utf8Encode(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c >= 0xD800 && c <= 0xDBFF && i + 1 < str.length) {
      const c2 = str.charCodeAt(i + 1);
      if (c2 >= 0xDC00 && c2 <= 0xDFFF) {
        const cp = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00);
        out.push(0xF0 | (cp >> 18));
        out.push(0x80 | ((cp >> 12) & 0x3F));
        out.push(0x80 | ((cp >> 6) & 0x3F));
        out.push(0x80 | (cp & 0x3F));
        i += 1;
        continue;
      }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) { out.push(0xC0 | (c >> 6)); out.push(0x80 | (c & 0x3F)); }
    else { out.push(0xE0 | (c >> 12)); out.push(0x80 | ((c >> 6) & 0x3F)); out.push(0x80 | (c & 0x3F)); }
  }
  return new Uint8Array(out);
}

function parseZip(bytes) {
  // Locate EOCD signature 0x06054b50 scanning from the end (≤ 65557 bytes)
  let eocd = -1;
  const maxBack = Math.min(65557, bytes.length);
  for (let i = bytes.length - 22; i >= bytes.length - maxBack; i--) {
    if (u32le(bytes, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("不是一个合法 ZIP/MOGRT（EOCD 找不到）");

  const totalEntries = u16le(bytes, eocd + 10);
  const cdOffset = u32le(bytes, eocd + 16);

  const entries = [];
  let p = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (u32le(bytes, p) !== 0x02014b50) throw new Error("CD 签名错误");
    const compMethod = u16le(bytes, p + 10);
    const modTime = u16le(bytes, p + 12);
    const modDate = u16le(bytes, p + 14);
    const crc = u32le(bytes, p + 16);
    const compSize = u32le(bytes, p + 20);
    const uncompSize = u32le(bytes, p + 24);
    const fnLen = u16le(bytes, p + 28);
    const exLen = u16le(bytes, p + 30);
    const cmLen = u16le(bytes, p + 32);
    const extAttr = u32le(bytes, p + 38);
    const lhOff = u32le(bytes, p + 42);
    const nameBytes = bytes.slice(p + 46, p + 46 + fnLen);
    const name = utf8Decode(nameBytes);

    // Data location from local file header
    if (u32le(bytes, lhOff) !== 0x04034b50) throw new Error("LFH 签名错误");
    const lhFnLen = u16le(bytes, lhOff + 26);
    const lhExLen = u16le(bytes, lhOff + 28);
    const dataStart = lhOff + 30 + lhFnLen + lhExLen;
    const data = bytes.slice(dataStart, dataStart + compSize);

    entries.push({ name, compMethod, crc, compSize, uncompSize, data, modTime, modDate, extAttr });
    p += 46 + fnLen + exLen + cmLen;
  }
  return entries;
}

function buildZip(entries) {
  const nameBytesList = entries.map(e => utf8Encode(e.name));
  let localsSize = 0;
  let cdSize = 0;
  for (let i = 0; i < entries.length; i++) {
    localsSize += 30 + nameBytesList[i].length + entries[i].compSize;
    cdSize += 46 + nameBytesList[i].length;
  }
  const total = localsSize + cdSize + 22;
  const out = new Uint8Array(total);
  const lhOffsets = [];
  let p = 0;

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const nb = nameBytesList[i];
    lhOffsets.push(p);
    wu32le(out, p, 0x04034b50);
    wu16le(out, p + 4, 20);
    wu16le(out, p + 6, 0);
    wu16le(out, p + 8, e.compMethod);
    wu16le(out, p + 10, e.modTime || 0);
    wu16le(out, p + 12, e.modDate || 0);
    wu32le(out, p + 14, e.crc);
    wu32le(out, p + 18, e.compSize);
    wu32le(out, p + 22, e.uncompSize);
    wu16le(out, p + 26, nb.length);
    wu16le(out, p + 28, 0);
    out.set(nb, p + 30);
    out.set(e.data, p + 30 + nb.length);
    p += 30 + nb.length + e.compSize;
  }

  const cdOffset = p;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const nb = nameBytesList[i];
    wu32le(out, p, 0x02014b50);
    wu16le(out, p + 4, 20);
    wu16le(out, p + 6, 20);
    wu16le(out, p + 8, 0);
    wu16le(out, p + 10, e.compMethod);
    wu16le(out, p + 12, e.modTime || 0);
    wu16le(out, p + 14, e.modDate || 0);
    wu32le(out, p + 16, e.crc);
    wu32le(out, p + 20, e.compSize);
    wu32le(out, p + 24, e.uncompSize);
    wu16le(out, p + 28, nb.length);
    wu16le(out, p + 30, 0);
    wu16le(out, p + 32, 0);
    wu16le(out, p + 34, 0);
    wu16le(out, p + 36, 0);
    wu32le(out, p + 38, e.extAttr || 0);
    wu32le(out, p + 42, lhOffsets[i]);
    out.set(nb, p + 46);
    p += 46 + nb.length;
  }

  wu32le(out, p, 0x06054b50);
  wu16le(out, p + 4, 0);
  wu16le(out, p + 6, 0);
  wu16le(out, p + 8, entries.length);
  wu16le(out, p + 10, entries.length);
  wu32le(out, p + 12, cdSize);
  wu32le(out, p + 16, cdOffset);
  wu16le(out, p + 20, 0);

  return out;
}

async function getEntryUncompressed(entry) {
  if (entry.compMethod === 0) return entry.data;
  if (entry.compMethod === 8) return await inflateRaw(entry.data);
  throw new Error(`不支持的压缩方式: ${entry.compMethod}`);
}

async function setEntryUncompressed(entry, newData) {
  entry.uncompSize = newData.length;
  entry.crc = crc32(newData);
  if (entry.compMethod === 0) {
    entry.data = newData;
  } else {
    entry.data = await deflateRaw(newData);
  }
  entry.compSize = entry.data.length;
}

async function readFileBytes(absPath) {
  const { storage } = require("uxp");
  const entry = await storage.localFileSystem.getEntryWithUrl(`file:${absPath}`);
  const buf = await entry.read({ format: storage.formats.binary });
  return new Uint8Array(buf instanceof ArrayBuffer ? buf : (buf.buffer || buf));
}

async function writeBytesToFolder(folder, name, bytes) {
  const { storage } = require("uxp");
  const file = await folder.createFile(name, { overwrite: true });
  await file.write(bytes.buffer, { format: storage.formats.binary });
  return file;
}

async function diagnoseMogrt(srcPath, placeholders) {
  log(`  === MOGRT 诊断扫描 ===`);
  const srcBytes = await readFileBytes(srcPath);
  log(`  MOGRT 总字节数: ${srcBytes.length}`);
  const entries = parseZip(srcBytes);
  log(`  ZIP 条目数: ${entries.length}`);
  for (const e of entries) {
    const methodName = e.compMethod === 0 ? "STORE" : e.compMethod === 8 ? "DEFLATE" : `#${e.compMethod}`;
    log(`  条目: ${e.name}  (${methodName}, 压缩=${e.compSize}, 原始=${e.uncompSize})`);
  }
  for (const entry of entries) {
    let data;
    try { data = await getEntryUncompressed(entry); } catch (e) {
      log(`    跳过 ${entry.name}: 解压失败 ${e?.message || e}`);
      continue;
    }
    for (const ph of placeholders) {
      const encodings = [
        { label: "UTF-16 LE", bytes: encUtf16Le(ph) },
        { label: "UTF-16 BE", bytes: encUtf16Be(ph) },
        { label: "UTF-8", bytes: utf8Encode(ph) },
      ];
      for (const enc of encodings) {
        const idx = findBytes(data, enc.bytes);
        if (idx >= 0) {
          log(`    ✓ "${ph.slice(0, 12)}…" 在 ${entry.name} offset=${idx} 编码=${enc.label}`);
        }
      }
      // Also try short prefix (first 5 chars) in UTF-16 LE
      const shortNeedle = encUtf16Le(ph.slice(0, 5));
      let found = 0;
      let pos = 0;
      while (found < 5) {
        const idx = findBytes(data, shortNeedle, pos);
        if (idx < 0) break;
        // dump 40 bytes around the match in both hex and ascii
        const start = Math.max(0, idx - 4);
        const end = Math.min(data.length, idx + 80);
        const slice = data.slice(start, end);
        let hex = "";
        let ascii = "";
        for (const b of slice) {
          hex += b.toString(16).padStart(2, "0") + " ";
          ascii += (b >= 0x20 && b < 0x7F) ? String.fromCharCode(b) : ".";
        }
        log(`    短前缀 "${ph.slice(0, 5)}" (UTF-16 LE) 在 ${entry.name} offset=${idx}`);
        log(`      hex:   ${hex.slice(0, 120)}`);
        log(`      ascii: ${ascii.slice(0, 60)}`);
        pos = idx + 1;
        found += 1;
      }
    }
  }
  log(`  === 诊断结束 ===`);
}

async function modifyMogrtPlaceholders(srcPath, outFolder, outName, replacements) {
  const srcBytes = await readFileBytes(srcPath);
  const entries = parseZip(srcBytes);

  const results = replacements.map(r => ({
    placeholder: r.placeholder,
    value: r.value,
    ok: false,
    where: null,
  }));

  for (const entry of entries) {
    if (!/\.json$/i.test(entry.name)) continue;
    let data;
    try { data = await getEntryUncompressed(entry); } catch (_) { continue; }
    let text = utf8Decode(data);
    let modified = false;

    for (let i = 0; i < replacements.length; i++) {
      if (results[i].ok) continue;
      const r = replacements[i];
      if (text.indexOf(r.placeholder) < 0) continue;
      text = text.split(r.placeholder).join(r.value || "");
      results[i].ok = true;
      results[i].where = entry.name;
      modified = true;
    }

    if (modified) {
      await setEntryUncompressed(entry, utf8Encode(text));
    }
  }

  const newBytes = buildZip(entries);
  const outFile = await writeBytesToFolder(outFolder, outName, newBytes);
  return { results, outFile };
}


async function getMediaPath(trackItem) {
  const raw = await trackItem.getProjectItem();
  if (!raw) return null;
  const candidates = [raw];
  try {
    if (ppro.ClipProjectItem && typeof ppro.ClipProjectItem.cast === "function") {
      const cast = ppro.ClipProjectItem.cast(raw);
      if (cast && cast !== raw) candidates.unshift(cast);
    }
  } catch (_) {}
  for (const pi of candidates) {
    try {
      if (typeof pi.getMediaFilePath === "function") {
        const p = await pi.getMediaFilePath();
        if (p) return String(p);
      }
    } catch (_) {}
  }
  try {
    if (ppro.Metadata && typeof ppro.Metadata.getProjectMetadata === "function") {
      const xmp = await ppro.Metadata.getProjectMetadata(raw);
      if (xmp) {
        const s = String(xmp);
        const m = s.match(/Column\.Intrinsic\.(?:FilePath|MediaPath)[^>]*>([^<]+)</i)
          || s.match(/<[a-z]+:FilePath>([^<]+)</i)
          || s.match(/file:\/\/(\/[^\s"<>]+)/);
        if (m) return m[1];
      }
    }
  } catch (_) {}
  return null;
}

// Trailing-only photos use convention: <birdName>_<originalFilename>.<ext>
// (Regular video-group photos and pre-existing camera filenames have no
// underscore in the basename, by user agreement.) Returns null if no
// underscore-prefixed bird name is present.
function tryExtractBirdName(filename) {
  const base = (filename || "").replace(/\.[^.]+$/, "");
  const us = base.indexOf("_");
  if (us <= 0) return null;
  return base.substring(0, us);
}

// Used for video-side bird name extraction. Falls back to the legacy
// "<name><letters><digits>" pattern (e.g. 乌鸫C0079) so existing video
// filenames keep working. Photos rely on tryExtractBirdName instead.
function extractBirdNameFromFilename(filename) {
  const direct = tryExtractBirdName(filename);
  if (direct !== null) return direct;
  const base = (filename || "").replace(/\.[^.]+$/, "");
  const m = base.match(/^(.+?)[A-Za-z]+\d+$/);
  return m ? m[1] : base;
}

function formatDate(d) {
  if (!d) return "";
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const dy = String(d.getDate()).padStart(2, "0");
  return `${y}/${mo}/${dy}`;
}

async function getFileCreationDate(path) {
  const { storage } = require("uxp");
  try {
    const entry = await storage.localFileSystem.getEntryWithUrl(`file:${path}`);
    const meta = await entry.getMetadata();
    return meta?.dateCreated || meta?.dateModified || null;
  } catch (_) {
    return null;
  }
}

async function readExifDateTimeOriginal(path) {
  const { storage } = require("uxp");
  let bytes;
  try {
    const entry = await storage.localFileSystem.getEntryWithUrl(`file:${path}`);
    const buf = await entry.read({ format: storage.formats.binary });
    bytes = buf instanceof ArrayBuffer ? new Uint8Array(buf) : new Uint8Array(buf?.buffer || buf);
  } catch (_) {
    return null;
  }
  if (bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) return null;
  let i = 2;
  while (i < bytes.length - 4) {
    if (bytes[i] !== 0xFF) return null;
    const marker = bytes[i + 1];
    if (marker === 0xD8 || marker === 0xD9 || marker === 0xDA) return null;
    const segSize = (bytes[i + 2] << 8) | bytes[i + 3];
    if (marker === 0xE1) {
      const segStart = i + 4;
      if (segSize >= 8 &&
          bytes[segStart] === 0x45 && bytes[segStart + 1] === 0x78 &&
          bytes[segStart + 2] === 0x69 && bytes[segStart + 3] === 0x66 &&
          bytes[segStart + 4] === 0x00 && bytes[segStart + 5] === 0x00) {
        return parseTiffDateTimeOriginal(bytes, segStart + 6);
      }
    }
    i += 2 + segSize;
  }
  return null;
}

function parseTiffDateTimeOriginal(bytes, base) {
  if (base + 8 > bytes.length) return null;
  const bo = (bytes[base] << 8) | bytes[base + 1];
  const le = bo === 0x4949;
  if (!le && bo !== 0x4D4D) return null;
  const u16 = (o) => le ? (bytes[o] | (bytes[o + 1] << 8)) : ((bytes[o] << 8) | bytes[o + 1]);
  const u32 = (o) => (le
    ? (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24))
    : ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3])) >>> 0;
  if (u16(base + 2) !== 42) return null;
  const ifd0 = base + u32(base + 4);
  const findTag = (ifdBase, tag) => {
    if (ifdBase + 2 > bytes.length) return null;
    const n = u16(ifdBase);
    for (let k = 0; k < n; k++) {
      const eo = ifdBase + 2 + k * 12;
      if (eo + 12 > bytes.length) return null;
      if (u16(eo) === tag) return eo;
    }
    return null;
  };
  const exifPtr = findTag(ifd0, 0x8769);
  if (!exifPtr) return null;
  const exifIfd = base + u32(exifPtr + 8);
  const dto = findTag(exifIfd, 0x9003);
  if (!dto) return null;
  const type = u16(dto + 2);
  const count = u32(dto + 4);
  if (type !== 2) return null;
  const dataOff = count > 4 ? base + u32(dto + 8) : dto + 8;
  let s = "";
  for (let k = 0; k < count - 1; k++) s += String.fromCharCode(bytes[dataOff + k]);
  const m = s.match(/^(\d{4}):(\d{2}):(\d{2})(?: (\d{2}):(\d{2}):(\d{2}))?/);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
}

async function getShootDateForGroup(group) {
  if (group.photos.length) {
    const path = await getMediaPath(group.photos[0].item);
    if (path) {
      const exif = await readExifDateTimeOriginal(path);
      if (exif) return { when: exif, source: "EXIF(照片)" };
      const created = await getFileCreationDate(path);
      if (created) return { when: created, source: "文件创建时间(照片)" };
    }
  }
  if (group.videos.length) {
    const path = await getMediaPath(group.videos[0].item);
    if (path) {
      const created = await getFileCreationDate(path);
      if (created) return { when: created, source: "文件创建时间(视频)" };
    }
  }
  return { when: null, source: "未找到" };
}

// Per-photo shoot-date lookup. Used by step 3 now that MOGRTs are
// generated per-photo (so each photo's date/location can differ).
async function getShootDateForPhoto(photo) {
  const path = photo.mediaPath || (await getMediaPath(photo.item));
  if (path) {
    const exif = await readExifDateTimeOriginal(path);
    if (exif) return { when: exif, source: "EXIF(照片)" };
    const created = await getFileCreationDate(path);
    if (created) return { when: created, source: "文件创建时间(照片)" };
  }
  return { when: null, source: "未找到" };
}

async function getSequenceFrameSize(sequence) {
  try {
    if (typeof sequence.getFrameSize === "function") {
      const r = await sequence.getFrameSize();
      if (r && r.width && r.height) return { width: r.width, height: r.height };
    }
  } catch (_) {}
  try {
    if (typeof sequence.getSettings === "function") {
      const s = await sequence.getSettings();
      if (s && typeof s.getVideoFrameRect === "function") {
        const r = await s.getVideoFrameRect();
        if (r && r.width && r.height) return { width: r.width, height: r.height };
      }
    }
  } catch (_) {}
  return null;
}

async function readImageDimensions(path) {
  const { storage } = require("uxp");
  let bytes;
  try {
    const entry = await storage.localFileSystem.getEntryWithUrl(`file:${path}`);
    const buf = await entry.read({ format: storage.formats.binary });
    bytes = buf instanceof ArrayBuffer ? new Uint8Array(buf) : new Uint8Array(buf?.buffer || buf);
  } catch (_) { return null; }
  if (bytes.length < 24) return null;

  if (bytes[0] === 0xFF && bytes[1] === 0xD8) {
    let i = 2;
    while (i < bytes.length - 9) {
      if (bytes[i] !== 0xFF) return null;
      const marker = bytes[i + 1];
      const isSOF = marker >= 0xC0 && marker <= 0xCF &&
        marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC;
      if (isSOF) {
        const height = (bytes[i + 5] << 8) | bytes[i + 6];
        const width = (bytes[i + 7] << 8) | bytes[i + 8];
        return { width, height };
      }
      if (marker === 0xD9 || marker === 0xDA) return null;
      const segSize = (bytes[i + 2] << 8) | bytes[i + 3];
      i += 2 + segSize;
    }
    return null;
  }
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) {
    const w = ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0;
    const h = ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0;
    return { width: w, height: h };
  }
  return null;
}

async function resolveMaybeAsync(v) {
  if (v && typeof v.then === "function") return await v;
  return v;
}

async function dumpComponentChain(trackItem) {
  const chain = await trackItem.getComponentChain();
  const count = await resolveMaybeAsync(chain.getComponentCount());
  const summary = [];
  for (let i = 0; i < count; i++) {
    const comp = await resolveMaybeAsync(chain.getComponentAtIndex(i));
    if (!comp) continue;
    let matchName = "", displayName = "";
    try { matchName = String(await resolveMaybeAsync(comp.getMatchName?.()) || ""); } catch (_) {}
    try { displayName = String(await resolveMaybeAsync(comp.getDisplayName?.()) || ""); } catch (_) {}
    const pCount = await resolveMaybeAsync(comp.getParamCount?.()) || 0;
    const paramNames = [];
    for (let j = 0; j < pCount; j++) {
      const param = await resolveMaybeAsync(comp.getParam?.(j));
      if (!param) continue;
      let pdn = param.displayName;
      if (pdn && typeof pdn.then === "function") pdn = await pdn;
      if (!pdn && typeof param.getDisplayName === "function") {
        try { pdn = await resolveMaybeAsync(param.getDisplayName()); } catch (_) {}
      }
      paramNames.push(String(pdn || "?"));
    }
    summary.push(`  component[${i}] match="${matchName}" display="${displayName}" params=[${paramNames.join(", ")}]`);
  }
  return summary;
}

async function findMotionScaleParam(trackItem) {
  const chain = await trackItem.getComponentChain();
  const count = await resolveMaybeAsync(chain.getComponentCount());
  for (let i = 0; i < count; i++) {
    const comp = await resolveMaybeAsync(chain.getComponentAtIndex(i));
    if (!comp) continue;
    let matchName = "", displayName = "";
    try { matchName = String(await resolveMaybeAsync(comp.getMatchName?.()) || ""); } catch (_) {}
    try { displayName = String(await resolveMaybeAsync(comp.getDisplayName?.()) || ""); } catch (_) {}
    if (!/motion/i.test(matchName) && !/motion|运动/i.test(displayName)) continue;
    const pCount = await resolveMaybeAsync(comp.getParamCount?.()) || 0;
    for (let j = 0; j < pCount; j++) {
      const param = await resolveMaybeAsync(comp.getParam?.(j));
      if (!param) continue;
      let pdn = param.displayName;
      if (pdn && typeof pdn.then === "function") pdn = await pdn;
      if (!pdn && typeof param.getDisplayName === "function") {
        try { pdn = await resolveMaybeAsync(param.getDisplayName()); } catch (_) {}
      }
      const name = String(pdn || "").trim().toLowerCase();
      if (name === "scale" || name === "缩放") return param;
    }
  }
  return null;
}

async function setPhotoUniformScale(project, trackItem, scalePct) {
  const param = await findMotionScaleParam(trackItem);
  if (!param) return false;
  await withLockedTransaction(project, `Set photo scale ${scalePct.toFixed(2)}`, () => {
    const kf = param.createKeyframe(scalePct);
    return [param.createSetValueAction(kf, true)];
  });
  return true;
}

async function scalePhotosToFill(project, sequence, photoEntries) {
  const frame = await getSequenceFrameSize(sequence);
  if (!frame) {
    log("无法获取 Sequence 尺寸，跳过照片缩放。");
    return;
  }
  log(`Sequence 尺寸: ${frame.width}×${frame.height}`);
  let done = 0;
  let dumped = false;
  for (const entry of photoEntries) {
    // Path/dimensions come from cached data (no live handle needed).
    const path = entry.mediaPath || (entry.item ? await getMediaPath(entry.item) : null);
    if (!path) { log(`  跳过（无法获得路径）: ${entry.displayName}`); continue; }
    const dims = await readImageDimensions(path);
    if (!dims) { log(`  跳过（无法读取尺寸）: ${path}`); continue; }
    const scalePct = Math.max(frame.width / dims.width, frame.height / dims.height) * 100;
    try {
      // Re-fetch a fresh handle by current position: the previous photo's scale
      // edit may have invalidated the handles collected up front.
      const item = await findV1ItemByEdgeSec(sequence, entry.startSec, "start");
      if (!item) { log(`  跳过（找不到素材 @ ${entry.startSec.toFixed(3)}s）: ${path.split(/[\\/]/).pop()}`); continue; }
      const ok = await setPhotoUniformScale(project, item, scalePct);
      if (ok) {
        log(`  ${dims.width}×${dims.height} → scale ${scalePct.toFixed(2)}%  | ${path.split(/[\\/]/).pop()}`);
        done += 1;
      } else {
        log(`  未找到 Motion>Scale 参数: ${path.split(/[\\/]/).pop()}`);
        if (!dumped) {
          dumped = true;
          log("  第一张的 ComponentChain 结构:");
          const lines = await dumpComponentChain(item);
          for (const l of lines) log(l);
        }
      }
    } catch (e) {
      log(`  设置失败 (${e?.message || e}): ${path.split(/[\\/]/).pop()}`);
    }
  }
  log(`已调整 ${done}/${photoEntries.length} 张照片的 scale。`);
}

async function getBirdNameForGroup(group) {
  // detectBirdBlocks already populates this; keep helper for back-compat.
  return group && group.birdName ? group.birdName : "";
}

// Reads the clip's name as it appears on the Sequence timeline (which the
// user can rename per-instance — distinct from the bin's projectItem.name).
async function getTrackItemSeqName(trackItem) {
  try {
    if (typeof trackItem?.getName === "function") {
      const n = await trackItem.getName();
      if (n) return String(n);
    }
  } catch (_) {}
  try {
    if (trackItem?.name) return String(trackItem.name);
  } catch (_) {}
  return "";
}

async function getProjectItemNameCandidates(trackItem) {
  const projectItem = await trackItem.getProjectItem();
  const names = [];
  try {
    if (projectItem?.name) names.push(String(projectItem.name));
  } catch (_) {}
  try {
    if (typeof projectItem?.getName === "function") {
      const n = await projectItem.getName();
      if (n) names.push(String(n));
    }
  } catch (_) {}
  try {
    if (typeof projectItem?.getMediaFilePath === "function") {
      const p = await projectItem.getMediaFilePath();
      if (p) names.push(String(p));
    }
  } catch (_) {}
  return names;
}

async function isStillImageTrackItem(trackItem) {
  const names = await getProjectItemNameCandidates(trackItem);
  const lower = names.map(v => v.toLowerCase());
  return lower.some(v => IMAGE_EXTS.some(ext => v.endsWith(ext)));
}

async function collectVideoTrackClips(sequence, trackIndex0) {
  try {
    const track = await sequence.getVideoTrack(trackIndex0);
    const items = await track.getTrackItems(ppro.Constants.TrackItemType.CLIP, false);
    const out = [];
    for (const it of items) {
      const s = await tickToSeconds(await it.getStartTime());
      const e = await tickToSeconds(await it.getEndTime());
      out.push({ startSec: s, endSec: e });
    }
    return out;
  } catch (_) { return []; }
}

async function collectAudioTrackClips(sequence, trackIndex0) {
  try {
    const track = await sequence.getAudioTrack(trackIndex0);
    const items = await track.getTrackItems(ppro.Constants.TrackItemType.CLIP, false);
    const out = [];
    for (const it of items) {
      const s = await tickToSeconds(await it.getStartTime());
      const e = await tickToSeconds(await it.getEndTime());
      out.push({ startSec: s, endSec: e });
    }
    return out;
  } catch (_) { return []; }
}

async function collectV1TransitionRanges(sequence) {
  try {
    const track = await sequence.getVideoTrack(0);
    const TT = ppro.Constants?.TrackItemType?.TRANSITION;
    if (!TT) return [];
    const items = await track.getTrackItems(TT, false);
    const out = [];
    for (const it of items) {
      try {
        const s = await tickToSeconds(await it.getStartTime());
        const e = await tickToSeconds(await it.getEndTime());
        out.push({ startSec: s, endSec: e });
      } catch (_) {}
    }
    return out;
  } catch (_) { return []; }
}

async function collectA1Items(sequence) {
  const items = await getAudioTrackItems(sequence, 0);
  const out = [];
  for (const item of items) {
    const start = await item.getStartTime();
    const end = await item.getEndTime();
    out.push({
      item,
      startSec: await tickToSeconds(start),
      endSec: await tickToSeconds(end),
    });
  }
  return out;
}

// Best-effort bird name extraction across multiple candidate basenames
// (typically project bin name + on-disk filename). Tries the underscore rule
// first on each candidate, then the legacy "<name><letters><digits>" regex.
// Returns null only if none of the candidates yield anything.
function bestBirdNameFromCandidates(candidates) {
  for (const c of candidates) {
    if (!c) continue;
    const r = tryExtractBirdName(c);
    if (r !== null) return r;
  }
  for (const c of candidates) {
    if (!c) continue;
    const base = (c || "").replace(/\.[^.]+$/, "");
    const m = base.match(/^(.+?)[A-Za-z]+\d+$/);
    if (m) return m[1];
  }
  return null;
}

async function collectV1OrderedItems(sequence) {
  const items = await getVideoTrackItems(sequence, 0);
  const enriched = [];
  for (const item of items) {
    const start = await item.getStartTime();
    const end = await item.getEndTime();
    const names = await getProjectItemNameCandidates(item);
    const isStill = names.some(n => IMAGE_EXTS.some(ext => n.toLowerCase().endsWith(ext)));
    const mediaPath = await getMediaPath(item);
    // Sequence clip name — this is what the user edits when they double-
    // click / rename a clip in the timeline (per-instance label).
    const seqClipRaw = await getTrackItemSeqName(item);
    const seqBasename = (seqClipRaw || "").split(/[\\/]/).pop() || "";
    // Bin display name (what user sees / can rename in PPro Project panel)
    const binBasename = ((names[0] || "").split(/[\\/]/).pop() || "");
    // Actual on-disk filename
    const diskBasename = mediaPath ? (mediaPath.split(/[\\/]/).pop() || "") : "";
    // Trailing-only marker: tries the <name>_<rest> rule on each candidate
    // in order. ANY of the three forms with an underscore prefix is enough
    // — user can rename in the sequence timeline, the project bin, or on
    // disk. null means "this is not a trailing-only photo".
    let underscoreBird = tryExtractBirdName(seqBasename);
    if (underscoreBird === null) underscoreBird = tryExtractBirdName(binBasename);
    if (underscoreBird === null && diskBasename) {
      underscoreBird = tryExtractBirdName(diskBasename);
    }
    // Best-effort bird name across all three candidates, including legacy
    // fallback (so videos named `乌鸫C0079.MP4` on disk still resolve even
    // if the timeline / bin name is something else).
    const birdName = bestBirdNameFromCandidates([seqBasename, binBasename, diskBasename]);
    enriched.push({
      item,
      start,
      end,
      startSec: await tickToSeconds(start),
      endSec: await tickToSeconds(end),
      isStill,
      isVideo: !isStill,
      displayName: seqBasename || binBasename || diskBasename || "(unnamed)",
      mediaPath: mediaPath || null,
      seqBasename,
      binBasename,
      diskBasename,
      basename: seqBasename || binBasename || diskBasename, // for log display
      underscoreBird,
      birdName,
    });
  }
  enriched.sort((a, b) => a.startSec - b.startSec);
  return enriched;
}

// Re-fetch a single fresh TrackItem by matching one of its edges to a known
// time. This is REQUIRED before every edit: applying any structural edit
// invalidates every TrackItem handle currently in memory — including handles
// referenced by other actions in the SAME executeTransaction — so held
// references throw "The script object is no longer valid.". We must re-acquire
// the exact item we're about to touch, immediately before touching it, and do
// one edit per transaction.
async function findTrackItemByEdgeSec(getItems, targetSec, edge, tolSec = 0.02) {
  const items = await getItems();
  let best = null;
  let bestD = tolSec;
  for (const item of items) {
    const tick = edge === "end" ? await item.getEndTime() : await item.getStartTime();
    const sec = await tickToSeconds(tick);
    const d = Math.abs(sec - targetSec);
    if (d <= bestD) { bestD = d; best = item; }
  }
  return best;
}

async function findV1ItemByEdgeSec(sequence, targetSec, edge) {
  return findTrackItemByEdgeSec(() => getVideoTrackItems(sequence, 0), targetSec, edge);
}

async function findA1ItemByStartSec(sequence, targetSec) {
  return findTrackItemByEdgeSec(() => getAudioTrackItems(sequence, 0), targetSec, "start");
}

// Group V1 items into bird groups. Each group is:
//   * "regular" — has at least one video, with photos that share the same
//     bird name (or have no bird name, treated as legacy convention)
//   * "trailing-only" — videos: [] plus photos: [...] for birds without video
//
// Single state machine, splitting groups whenever the bird name changes:
//   - A video starts a new group if the previous group had photos
//   - A photo joins the current video group if its bird name matches the
//     video's bird name (or photo has no extractable bird name = legacy)
//   - A photo with a different bird name from the current video group
//     starts a new (trailing-only) group
//   - In trailing-only mode, consecutive photos with the same bird name are
//     one group; a new bird name starts a new group
//
// Each group carries a `birdName` (string or null).
async function detectBirdBlocks(sequence) {
  const ordered = await collectV1OrderedItems(sequence);

  const groups = [];
  let currentVideoBlock = [];
  let currentPhotoGroup = [];
  let currentBirdName = null;

  function flushGroup() {
    // Drop video-only blocks (matches old behavior — only groups with
    // photos make it into the result).
    if (currentPhotoGroup.length > 0) {
      groups.push({
        videos: [...currentVideoBlock],
        photos: [...currentPhotoGroup],
        birdName: currentBirdName,
      });
    }
    currentVideoBlock = [];
    currentPhotoGroup = [];
    currentBirdName = null;
  }

  for (const entry of ordered) {
    if (entry.isVideo) {
      // A new video — if photos are pending, flush as previous group.
      if (currentPhotoGroup.length > 0) flushGroup();
      currentVideoBlock.push(entry);
      // Video's bird name uses the legacy-fallback `birdName` (so "鸟AC0079.MP4"
      // resolves to "鸟A" via the trailing letter+digit regex). Don't overwrite
      // if multiple videos in the same block.
      if (currentBirdName === null) currentBirdName = entry.birdName;
      continue;
    }
    if (!entry.isStill) continue;

    // For photos we use the STRICT underscore-only extraction. A photo with
    // no underscore prefix is treated as "no bird name" → legacy regular
    // group photo. This avoids the legacy regex misfiring on camera names
    // like "DSC04895-sig.jpg".
    const photoBird = entry.underscoreBird;

    if (currentVideoBlock.length > 0) {
      // We are inside a regular (video-led) group.
      // Photo joins iff its bird name matches the video's OR the photo has
      // no underscore prefix at all (legacy: original camera name).
      const matches = (photoBird === null) || (photoBird === currentBirdName);
      if (matches) {
        currentPhotoGroup.push(entry);
      } else {
        // Different bird name → flush current regular group, start a new
        // (trailing-only) group with this photo.
        flushGroup();
        currentPhotoGroup.push(entry);
        currentBirdName = photoBird;
      }
      continue;
    }

    // No active video block: we're in trailing-only territory.
    if (currentPhotoGroup.length === 0) {
      currentPhotoGroup.push(entry);
      currentBirdName = photoBird;
    } else if (photoBird === currentBirdName) {
      currentPhotoGroup.push(entry);
    } else {
      flushGroup();
      currentPhotoGroup.push(entry);
      currentBirdName = photoBird;
    }
  }
  flushGroup();

  return groups;
}

async function normalizePhotoDurationsAndCloseGaps(config) {
  const { project, sequence } = await getActiveSequenceOrThrow();
  const ordered = await collectV1OrderedItems(sequence);
  const a1Items = await collectA1Items(sequence);
  const stills = ordered.filter(entry => entry.isStill);
  const videos = ordered.filter(entry => entry.isVideo);

  log(`识别结果：V1 上共 ${ordered.length} 个素材（图片 ${stills.length}，视频 ${videos.length}）。`);
  for (let i = 0; i < ordered.length; i++) {
    const e = ordered[i];
    log(`  [${i}] ${e.isStill ? "照片" : "视频"}  ${e.startSec.toFixed(3)}s → ${e.endSec.toFixed(3)}s  | ${e.displayName}`);
  }
  if (ordered.length === 0) {
    throw new Error("V1 轨道上没有素材。");
  }
  if (stills.length === 0) {
    throw new Error("没有识别到任何图片。请确认照片素材是否在 V1，且文件名保留有图片扩展名。");
  }

  // Edits go through executeEdit → withLockedTransaction, which wraps the
  // create*Action calls in project.lockedAccess() (required — otherwise they
  // throw "The script object is no longer valid." due to background rendering).
  //
  // We compute a NUMERIC plan first (positions only), then do ONE edit per
  // transaction, re-fetching a fresh handle by its current position right before
  // each edit. Processing left-to-right, an item is untouched (still at its
  // original start) when we reach it, so we locate it by original start, then —
  // for a photo that also needs resizing — by its post-move start.
  const EPS = 1e-6;
  const plan = []; // numeric only: { index, isStill, isVideo, origStart, newStart, newEnd, offsetSec, needMove, needResize, audioStarts }
  let cursorSec = 0;
  for (let i = 0; i < ordered.length; i++) {
    const entry = ordered[i];
    const oldStart = entry.startSec;
    const oldDuration = entry.endSec - entry.startSec;
    const newDuration = entry.isStill ? config.photoDurationSec : oldDuration;
    const newStart = cursorSec;
    const newEnd = cursorSec + newDuration;
    const offsetSec = newStart - oldStart;
    const needMove = Math.abs(offsetSec) > EPS;
    const needResize = entry.isStill && Math.abs(newDuration - oldDuration) > EPS;
    cursorSec = newEnd;
    // Original start positions of this video's linked A1 audio (only videos have
    // linked audio to drag along; matched by shared start, from ORIGINAL layout).
    const audioStarts = (needMove && entry.isVideo)
      ? a1Items.filter(a => Math.abs(a.startSec - oldStart) < 0.01).map(a => a.startSec)
      : [];
    plan.push({ index: i, isStill: entry.isStill, isVideo: entry.isVideo, origStart: oldStart, newStart, newEnd, offsetSec, needMove, needResize, audioStarts });
  }

  const todo = plan.filter(p => p.needMove || p.needResize);
  log(`需要调整 ${todo.length}/${plan.length} 个素材（其余已在正确位置）。`);

  let doneEdits = 0;
  for (const p of todo) {
    // Per-item stage marker so a hard failure pinpoints the exact item/op.
    let stage = "";
    try {
      // MOVE first (photo or video). Item is untouched → at its original start.
      if (p.needMove) {
        stage = "move";
        const item = await findV1ItemByEdgeSec(sequence, p.origStart, "start");
        if (!item) {
          log(`  [跳过] [${p.index}] 原位 ${p.origStart.toFixed(3)}s 找不到对应素材。`);
          continue;
        }
        if (typeof item.createMoveAction !== "function") {
          throw new Error("当前 SDK 不支持 TrackItem.createMoveAction，无法把素材移到更早位置。请升级 Premiere / UXP。");
        }
        await executeEdit(
          `Move [${p.index}] ${p.origStart.toFixed(3)}→${p.newStart.toFixed(3)}s`,
          () => [item.createMoveAction(makeTickFromSeconds(p.offsetSec))]
        );
        doneEdits += 1;
        // Drag each linked A1 audio clip by the same offset — one edit each. The
        // audio is still at the video's original start (we only moved the video).
        for (const aStart of p.audioStarts) {
          stage = "move-audio";
          const aud = await findA1ItemByStartSec(sequence, aStart);
          if (!aud || typeof aud.createMoveAction !== "function") continue;
          await executeEdit(
            `Move linked audio ${aStart.toFixed(3)}→${(aStart + p.offsetSec).toFixed(3)}s`,
            () => [aud.createMoveAction(makeTickFromSeconds(p.offsetSec))]
          );
        }
      }
      // RESIZE (photos only). After the move it sits at newStart; if it didn't
      // move it's still at origStart (== newStart in that case).
      if (p.needResize) {
        stage = "resize";
        const at = p.needMove ? p.newStart : p.origStart;
        const item = await findV1ItemByEdgeSec(sequence, at, "start");
        if (!item) {
          log(`  [跳过] [${p.index}] 位置 ${at.toFixed(3)}s 找不到对应素材（无法设定时长）。`);
          continue;
        }
        await executeEdit(
          `Resize [${p.index}] end→${p.newEnd.toFixed(3)}s`,
          () => [item.createSetEndAction(makeTickFromSeconds(p.newEnd))]
        );
        doneEdits += 1;
      }
    } catch (e) {
      log(`  [失败] 素材 [${p.index}] 在「${stage}」阶段出错: ${e && e.message ? e.message : String(e)}`);
      throw e;
    }
  }

  log(`已处理 ${ordered.length} 个素材（执行 ${doneEdits} 次编辑）：图片统一为 ${config.photoDurationSec}s，V1 素材首尾相连。`);

  log("开始：调整照片 scale 使其填满画面...");
  // The transaction above invalidated the TrackItem references in `stills`
  // (they were collected before the edit). Re-collect fresh references so the
  // scale step doesn't hit "The script object is no longer valid.".
  const freshStills = (await collectV1OrderedItems(sequence)).filter(e => e.isStill);
  await scalePhotosToFill(project, sequence, freshStills);
}

function buildAddTransitionOptions(durationSec, applyToStart = false) {
  const setup = (o) => o
    .setApplyToStart(applyToStart)
    .setForceSingleSided(true)
    .setDuration(makeTickFromSeconds(durationSec));
  try {
    return setup(ppro.AddTransitionOptions());
  } catch (_) {
    return setup(new ppro.AddTransitionOptions());
  }
}

// For step 5: incoming "fade FROM white" on the first photo of a trailing-
// only group. Must visually end up entirely within the first 0.2s of the
// first photo (= aligned to start of the cut).
//
// Empirically in this PPro UXP version:
//   * setForceSingleSided(true) coerces the transition to OUTGOING on the
//     previous clip, regardless of applyToStart. Don't use here.
//   * setAlignment(numeric) doesn't honor "start at cut" with any common
//     enum value (1 lands at trackItem out-point in practice).
//   * setApplyToStart(true) + no forceSingleSided + no setAlignment correctly
//     places a two-sided transition entirely on the incoming side of the
//     cut — visually identical to a single-sided incoming for our case.
//
// Caveat (currently moot): a two-sided transition can theoretically request
// tail frames from the previous clip during render. For PHOTO → PHOTO cuts
// (the only case step 5 currently runs on), there's no real tail material
// and no neighbor-aware effects in play, so this is fine. If we ever extend
// step 5 to VIDEO → PHOTO cuts where the video has Warp Stabilizer, we'll
// need a true single-sided incoming via a different API path.
function buildEntryFlashOptions(durationSec) {
  const setup = (o) => o
    .setApplyToStart(true)
    .setDuration(makeTickFromSeconds(durationSec));
  try {
    return setup(ppro.AddTransitionOptions());
  } catch (_) {
    return setup(new ppro.AddTransitionOptions());
  }
}

async function addDipToWhiteTransitions(config) {
  const { project, sequence } = await getActiveSequenceOrThrow();
  const groups = await detectBirdBlocks(sequence);
  log(`识别到 ${groups.length} 组鸟片段。`);

  const ordered = await collectV1OrderedItems(sequence);
  const lastPhotoEnd = Math.max(0, ...ordered.filter(e => e.isStill).map(e => e.endSec));
  const trailingVideos = ordered.filter(e => e.isVideo && e.startSec >= lastPhotoEnd);
  if (trailingVideos.length > 0) {
    log(`尾部有 ${trailingVideos.length} 段"没有后续照片"的视频，将不会添加转场。`);
  }

  const matchNames = await ppro.TransitionFactory.getVideoTransitionMatchNames();
  const dipName =
    matchNames.find(n => /dip\s*to\s*white/i.test(n)) ||
    matchNames.find(n => /dip.*white/i.test(n));
  if (!dipName) {
    log(`完整转场列表: ${JSON.stringify(matchNames)}`);
    throw new Error("未找到 Dip to White。");
  }
  log(`选用: ${dipName}`);

  const factory = ppro.TransitionFactory;
  const makeTransition =
    (typeof factory.createVideoTransition === "function" && factory.createVideoTransition.bind(factory)) ||
    (typeof factory.createVideoTransitionByMatchName === "function" && factory.createVideoTransitionByMatchName.bind(factory));
  if (!makeTransition) throw new Error("TransitionFactory 没有 createVideoTransition 或 createVideoTransitionByMatchName。");

  const existingTransitions = await collectV1TransitionRanges(sequence);
  log(`V1 已有 ${existingTransitions.length} 个转场。`);

  let planned = 0;
  let added = 0;
  let skipped = 0;
  for (const group of groups) {
    if (!group.videos.length || !group.photos.length) continue;
    planned += 1;
    const lastVideo = group.videos[group.videos.length - 1];
    const hasEndTransition = existingTransitions.some(t => Math.abs(t.endSec - lastVideo.endSec) < 0.05);
    if (hasEndTransition) {
      skipped += 1;
      log(`  [跳过] 视频末端 ${lastVideo.endSec.toFixed(3)}s 已有转场。`);
      continue;
    }
    try {
      // Re-acquire a fresh reference: a previous group's transition may have
      // invalidated the TrackItem collected during detection.
      const freshItem = await findV1ItemByEdgeSec(sequence, lastVideo.endSec, "end");
      if (!freshItem) {
        log(`  [失败] 视频末端 ${lastVideo.endSec.toFixed(3)}s: 找不到对应素材（可能已被移动）。`);
        continue;
      }
      const transition = await makeTransition(dipName);
      const opts = buildAddTransitionOptions(config.transitionDurationSec);
      await withLockedTransaction(project, `Dip to White @ ${lastVideo.endSec.toFixed(3)}s`,
        () => [freshItem.createAddVideoTransitionAction(transition, opts)]);
      added += 1;
      log(`  [ok] 视频末端 ${lastVideo.endSec.toFixed(3)}s 加入转场。`);
    } catch (e) {
      log(`  [失败] 视频末端 ${lastVideo.endSec.toFixed(3)}s: ${e?.message || e}`);
    }
  }
  log(`计划 ${planned} 个，跳过 ${skipped} 个（已有），成功 ${added} 个。`);
}

// Insert a MOGRT onto videoTrackIndex0 at startSec with the given duration,
// WITHOUT ripple-pushing existing clips on that track.
//
// PPro's SequenceEditor.insertMogrtFromPath ripples (pushes later clips on
// the same track). Workaround: insert at a far-future timestamp where the
// track is guaranteed empty, trim, then move into the target position.
// The move is purely a position change — it doesn't ripple either side.
//
// Caller must have already verified the target range is free (no overlap),
// otherwise the move will overwrite whatever is at the destination.
async function insertBirdInfoMogrt(sequence, mogrtPath, startSec, durationSec, videoTrackIndex0) {
  const editor = await ppro.SequenceEditor.getEditor(sequence);
  const project = await ppro.Project.getActiveProject();

  // Compute a "safe" parking spot past every existing clip on that track.
  const allClips = await collectVideoTrackClips(sequence, videoTrackIndex0);
  let safeStart = startSec + durationSec + 60;
  for (const c of allClips) {
    if (c.endSec + 60 > safeStart) safeStart = c.endSec + 60;
  }

  const inserted = await editor.insertMogrtFromPath(
    mogrtPath,
    makeTickFromSeconds(safeStart),
    videoTrackIndex0,
    -1
  );
  if (!inserted || inserted.length === 0) throw new Error("插入 MOGRT 失败。");
  const trackItem = inserted[0];

  // Trim to the desired duration in-place (still parked at safeStart).
  await withLockedTransaction(project, "Set MOGRT duration",
    () => [trackItem.createSetEndAction(makeTickFromSeconds(safeStart + durationSec))]);

  // Move the trimmed clip into its target slot — one edit per transaction, with
  // a fresh handle re-fetched after the set-end edit above.
  const offsetSec = startSec - safeStart;
  if (Math.abs(offsetSec) > 1e-6) {
    const fresh = await findTrackItemByEdgeSec(
      () => getVideoTrackItems(sequence, videoTrackIndex0), safeStart, "start"
    );
    const moveItem = fresh || trackItem;
    await withLockedTransaction(project, "Move MOGRT to target",
      () => [moveItem.createMoveAction(makeTickFromSeconds(offsetSec))]);
    return moveItem;
  }
  return trackItem;
}

const PLACEHOLDER_NAME = "_NAME_";
const PLACEHOLDER_LOCATION = "_LOCATION_";
const PLACEHOLDER_DATE = "_DATE_";

function logGroupSummary(groups) {
  const regularCount = groups.filter(g => g.videos.length > 0).length;
  const trailingCount = groups.filter(g => g.videos.length === 0).length;
  log(`检测到 ${groups.length} 组（常规 ${regularCount}，无视频 ${trailingCount}）：`);
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const kind = g.videos.length === 0 ? "无视频" : "常规";
    const refStart = g.photos.length > 0 ? g.photos[0].startSec : (g.videos[0]?.startSec || 0);
    const refEnd = g.photos.length > 0
      ? g.photos[g.photos.length - 1].endSec
      : (g.videos[g.videos.length - 1]?.endSec || 0);
    const nm = g.birdName ? `"${g.birdName}"` : "(无)";
    log(`  [组 ${i + 1}] ${kind}  videos=${g.videos.length}  photos=${g.photos.length}  鸟名=${nm}  ${refStart.toFixed(3)}s–${refEnd.toFixed(3)}s`);
  }
}

async function logPhotoBasenamesForDiagnosis(sequence) {
  const ordered = await collectV1OrderedItems(sequence);
  const stills = ordered.filter(e => e.isStill);
  log(`未识别到无视频组——以下是 V1 上 ${stills.length} 张照片的实际名字（用于诊断）：`);
  for (let i = 0; i < stills.length; i++) {
    const e = stills[i];
    const u = e.underscoreBird === null ? "null" : `"${e.underscoreBird}"`;
    log(`  [${i}] @${e.startSec.toFixed(2)}s  seq="${e.seqBasename}"  bin="${e.binBasename}"  disk="${e.diskBasename}"  underscoreBird=${u}`);
  }
  log(`提示：插件检测三种名字（时间线 clip 名 / bin 名 / 硬盘文件名），其中任一以 <鸟名>_ 开头即认作无视频组。`);
}

async function addBirdTextLayers(config) {
  const { project, sequence } = await getActiveSequenceOrThrow();
  const projectPath = await getProjectPathOrThrow(project);
  const mogrtPath = resolveRelativeToProject(projectPath, config.mogrtRelPath);
  log(`MOGRT 模板: ${mogrtPath}`);
  if (locations.length === 0) {
    log(`地点: (未添加)`);
  } else {
    log(`地点（${locations.length} 条，按时间分段）:`);
    for (const loc of locations) {
      log(`  ${displayLocationTime(loc)}  ${loc.name}`);
    }
  }
  const groups = await detectBirdBlocks(sequence);
  logGroupSummary(groups);
  const trailingCount = groups.filter(g => g.videos.length === 0).length;
  if (trailingCount === 0) {
    await logPhotoBasenamesForDiagnosis(sequence);
  }
  const textTrackIndex0 = config.textTrackIndex1Based - 1;
  const existingTextClips = await collectVideoTrackClips(sequence, textTrackIndex0);
  log(`V${config.textTrackIndex1Based} 已有 ${existingTextClips.length} 个 clip。`);

  const { storage } = require("uxp");
  const tempFolder = await storage.localFileSystem.getTemporaryFolder();
  log(`临时 MOGRT 输出目录: ${tempFolder.nativePath || "(UXP temp)"}`);

  let created = 0;
  let skipped = 0;
  const tempFilesToCleanup = [];

  for (let gi = 0; gi < groups.length; gi++) {
    const group = groups[gi];
    if (!group.photos.length) continue;
    const isTrailingOnly = group.videos.length === 0;
    const tag = isTrailingOnly ? "无视频组" : "组";

    // For trailing-only groups, a null birdName means the first photo had no
    // <name>_<rest> prefix — skip and warn (per spec).
    if (isTrailingOnly && !group.birdName) {
      const firstName = group.photos[0].basename || group.photos[0].displayName || "(unnamed)";
      log(`  [跳过] ${tag} ${gi + 1}: 首张照片 "${firstName}" 无法提取鸟名（缺少下划线前缀）。`);
      skipped += 1;
      continue;
    }

    const birdName = group.birdName || "";

    // Per-photo MOGRT: bird name comes from the group, but date and location
    // are looked up per-photo so that photos taken at different times/places
    // can carry their own labels.
    for (let pi = 0; pi < group.photos.length; pi++) {
      const photo = group.photos[pi];
      const startSec = photo.startSec;
      const endSec = photo.endSec;
      const duration = endSec - startSec;

      const hasOverlap = existingTextClips.some(c =>
        c.endSec > startSec + 0.01 && c.startSec < endSec - 0.01);
      if (hasOverlap) {
        skipped += 1;
        log(`  [跳过] ${tag} ${gi + 1} 照片#${pi + 1}: V${config.textTrackIndex1Based} 在 ${startSec.toFixed(3)}s–${endSec.toFixed(3)}s 已有内容。`);
        continue;
      }

      const { when, source } = await getShootDateForPhoto(photo);
      const dateStr = when ? formatDate(when) : "";
      const locName = getLocationForTime(when);
      log(`  ${tag} ${gi + 1} 照片#${pi + 1}: Name="${birdName || "(未识别)"}"  Location="${locName || "(未匹配)"}"  Date="${dateStr || "(未识别)"}"  拍摄时间="${when ? formatDateTimeShort(when) : "?"}" [${source}]`);

      const replacements = [
        { placeholder: PLACEHOLDER_NAME, value: birdName || "" },
        { placeholder: PLACEHOLDER_LOCATION, value: locName || "" },
        { placeholder: PLACEHOLDER_DATE, value: dateStr || "" },
      ];

      let tempMogrtPath = null;
      try {
        const outName = `bird-mogrt-${Date.now()}-${gi}-${pi}.mogrt`;
        const { results, outFile } = await modifyMogrtPlaceholders(mogrtPath, tempFolder, outName, replacements);
        for (const r of results) {
          if (r.ok) log(`    替换 ${r.placeholder.slice(0, 10)}… -> "${r.value}" @ ${r.where}`);
          else log(`    ✗ ${r.placeholder.slice(0, 10)}… 未在 MOGRT 字节中找到`);
        }
        tempMogrtPath = outFile.nativePath;
        tempFilesToCleanup.push(outFile);
      } catch (e) {
        log(`    [失败] 生成临时 MOGRT: ${e?.message || e}`);
        continue;
      }

      try {
        await insertBirdInfoMogrt(sequence, tempMogrtPath, startSec, duration, textTrackIndex0);
        // Track the new MOGRT in our local snapshot so subsequent photos in
        // the same run see it as "already there" and skip.
        existingTextClips.push({ startSec, endSec });
        created += 1;
      } catch (e) {
        log(`    [失败] 插入临时 MOGRT: ${e?.message || e}`);
      }
    }
  }

  log(`已创建 ${created} 个文字层，跳过 ${skipped} 个（已有）。`);

  let cleaned = 0;
  for (const f of tempFilesToCleanup) {
    try { await f.delete(); cleaned += 1; } catch (_) {}
  }
  if (cleaned > 0) log(`已清理 ${cleaned} 个临时 MOGRT 文件。`);
}

async function findProjectItemByBasename(root, basename) {
  const target = basename.toLowerCase();
  const items = await root.getItems();
  for (const item of items) {
    const name = (item.name || "").toLowerCase();
    if (name === target) return item;
  }
  return null;
}

async function addShutterSounds(config) {
  const { project, sequence } = await getActiveSequenceOrThrow();
  const projectPath = await getProjectPathOrThrow(project);
  const shutterPath = resolveRelativeToProject(projectPath, config.shutterRelPath);
  log(`快门音路径: ${shutterPath}`);
  const root = await project.getRootItem();

  const basename = shutterPath.split(/[\\/]/).pop() || "shutter.wav";
  let shutterItem = await findProjectItemByBasename(root, basename);
  if (!shutterItem) {
    await project.importFiles([shutterPath], true, root, false);
    shutterItem = await findProjectItemByBasename(root, basename);
  }
  if (!shutterItem) throw new Error(`${basename} 导入后未找到。请确认 ${shutterPath} 是否存在。`);

  const editor = await ppro.SequenceEditor.getEditor(sequence);
  const groups = await detectBirdBlocks(sequence);
  logGroupSummary(groups);
  const audioTrackIndex0 = config.audioTrackIndex1Based - 1;
  const existingAudio = await collectAudioTrackClips(sequence, audioTrackIndex0);
  log(`A${config.audioTrackIndex1Based} 已有 ${existingAudio.length} 个 clip。`);

  // Build (photo, targetSec, shifted?) plan. The FIRST photo of every regular
  // (video-bearing) group gets its shutter shifted earlier by transition
  // duration so it aligns with the white flash at the END of the preceding
  // video (step 2). Trailing-only groups keep all shutters at photo start
  // because their flash is correctly at photo start (step 5).
  const offset = config.transitionDurationSec;
  const tasks = [];
  for (const group of groups) {
    const isVideoGroup = group.videos.length > 0;
    for (let i = 0; i < group.photos.length; i++) {
      const photo = group.photos[i];
      const shifted = isVideoGroup && i === 0;
      const targetSec = shifted ? Math.max(0, photo.startSec - offset) : photo.startSec;
      tasks.push({ photo, targetSec, shifted });
    }
  }

  let count = 0;
  let skipped = 0;
  let shiftedAdded = 0;
  await withLockedTransaction(project, "Overwrite shutter sounds", () => {
    // Reset counters — buildActions may run more than once under retry.
    count = 0;
    skipped = 0;
    shiftedAdded = 0;
    const actions = [];
    for (const t of tasks) {
      // Idempotency: skip if there's already audio at the target OR (for
      // shifted slots) at the photo's original startSec — the latter catches
      // legacy shutters from a previous run that didn't shift.
      const hasAtTarget = existingAudio.some(c => Math.abs(c.startSec - t.targetSec) < 0.02);
      const hasAtOrig = t.shifted
        ? existingAudio.some(c => Math.abs(c.startSec - t.photo.startSec) < 0.02)
        : false;
      if (hasAtTarget || hasAtOrig) {
        skipped += 1;
        continue;
      }
      actions.push(editor.createOverwriteItemAction(
        shutterItem,
        makeTickFromSeconds(t.targetSec),
        -1,
        audioTrackIndex0
      ));
      count += 1;
      if (t.shifted) shiftedAdded += 1;
    }
    return actions;
  });
  log(`已写入 ${count} 个快门音，其中 ${shiftedAdded} 个是常规组首张照片提前 ${offset.toFixed(2)}s 写入（对齐视频末端闪白）。跳过 ${skipped} 个（对应位置已有音频）。`);
}

// Step 5: each "trailing-only" bird group (videos: []) gets a single-sided
// "fade FROM white" Dip to White at the start of its first photo. Idempotent:
// if a transition already covers that photo's start (within 0.05s), skip.
async function addBirdEntryFlashTransitions(config) {
  const { project, sequence } = await getActiveSequenceOrThrow();
  const groups = await detectBirdBlocks(sequence);
  logGroupSummary(groups);
  const trailingGroups = groups.filter(g => g.videos.length === 0 && g.photos.length > 0);
  if (trailingGroups.length === 0) {
    await logPhotoBasenamesForDiagnosis(sequence);
    return;
  }

  const matchNames = await ppro.TransitionFactory.getVideoTransitionMatchNames();
  const dipName =
    matchNames.find(n => /dip\s*to\s*white/i.test(n)) ||
    matchNames.find(n => /dip.*white/i.test(n));
  if (!dipName) {
    log(`完整转场列表: ${JSON.stringify(matchNames)}`);
    throw new Error("未找到 Dip to White。");
  }
  log(`选用: ${dipName}`);

  const factory = ppro.TransitionFactory;
  const makeTransition =
    (typeof factory.createVideoTransition === "function" && factory.createVideoTransition.bind(factory)) ||
    (typeof factory.createVideoTransitionByMatchName === "function" && factory.createVideoTransitionByMatchName.bind(factory));
  if (!makeTransition) throw new Error("TransitionFactory 没有 createVideoTransition 或 createVideoTransitionByMatchName。");

  const existingTransitions = await collectV1TransitionRanges(sequence);
  log(`V1 已有 ${existingTransitions.length} 个转场。`);

  let planned = 0;
  let added = 0;
  let skipped = 0;
  for (let i = 0; i < trailingGroups.length; i++) {
    const group = trailingGroups[i];
    if (!group.birdName) {
      const firstName = group.photos[0].basename || group.photos[0].displayName || "(unnamed)";
      log(`  [跳过] 无视频组 ${i + 1}: 首张照片 "${firstName}" 无法提取鸟名（缺少下划线前缀）。`);
      skipped += 1;
      continue;
    }
    planned += 1;
    const firstPhoto = group.photos[0];
    // Check either edge — catches both correctly-placed incoming transitions
    // (t.startSec == firstPhoto.startSec) AND mis-placed outgoing-on-previous
    // ones from earlier broken runs (t.endSec == firstPhoto.startSec).
    const nearbyTransition = existingTransitions.some(t =>
      Math.abs(t.startSec - firstPhoto.startSec) < 0.05 ||
      Math.abs(t.endSec - firstPhoto.startSec) < 0.05
    );
    if (nearbyTransition) {
      skipped += 1;
      log(`  [跳过] "${group.birdName}" 起点 ${firstPhoto.startSec.toFixed(3)}s 附近已有转场（可能是旧版本错放在前一张末尾的，请手动删除后重跑）。`);
      continue;
    }
    try {
      // Re-acquire a fresh reference: a previous group's transition may have
      // invalidated the TrackItem collected during detection.
      const freshItem = await findV1ItemByEdgeSec(sequence, firstPhoto.startSec, "start");
      if (!freshItem) {
        log(`  [失败] "${group.birdName}" 起点 ${firstPhoto.startSec.toFixed(3)}s: 找不到对应素材（可能已被移动）。`);
        continue;
      }
      const transition = await makeTransition(dipName);
      const opts = buildEntryFlashOptions(config.transitionDurationSec);
      await withLockedTransaction(project, `Dip from White @ ${firstPhoto.startSec.toFixed(3)}s`,
        () => [freshItem.createAddVideoTransitionAction(transition, opts)]);
      added += 1;
      log(`  [ok] "${group.birdName}" 起点 ${firstPhoto.startSec.toFixed(3)}s 加入闪白。`);
    } catch (e) {
      log(`  [失败] "${group.birdName}" 起点 ${firstPhoto.startSec.toFixed(3)}s: ${e?.message || e}`);
    }
  }
  log(`计划 ${planned} 个，跳过 ${skipped} 个，成功 ${added} 个。`);
}

function renderLocationList() {
  const list = document.getElementById("locationList");
  if (!list) return;
  list.textContent = "";
  for (const entry of locations) {
    const row = document.createElement("div");
    row.className = "location-entry";
    const tSpan = document.createElement("span");
    tSpan.className = "loc-time";
    tSpan.textContent = displayLocationTime(entry);
    const nSpan = document.createElement("span");
    nSpan.className = "loc-name";
    nSpan.textContent = entry.name;
    const del = document.createElement("button");
    del.type = "button";
    del.textContent = "删除";
    del.addEventListener("click", () => {
      const idx = locations.indexOf(entry);
      if (idx >= 0) locations.splice(idx, 1);
      renderLocationList();
    });
    row.appendChild(tSpan);
    row.appendChild(nSpan);
    row.appendChild(del);
    list.appendChild(row);
  }
}

function wireUiOnce() {
  if (initialized) return;
  initialized = true;
  logEl = document.getElementById("log");
  log("面板已加载。点击按钮后，这里应该立刻出现日志。\n如果完全没有任何新日志，说明主脚本没有正确加载。\n");

  renderLocationList();

  document.getElementById("btnAddLocations").addEventListener("click", () => {
    const textarea = document.getElementById("locationsText");
    const raw = textarea.value || "";
    const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
    if (lines.length === 0) {
      log("请先在输入框里填写地点（每行一个）。");
      return;
    }
    let added = 0;
    for (const line of lines) {
      const parsed = parseLocationLine(line);
      if (!parsed.ok) {
        log(`地点 "${line}" 格式错误: ${parsed.error}`);
        continue;
      }
      locations.push({ time: parsed.time, name: parsed.name, isTimeOnly: parsed.isTimeOnly });
      added += 1;
    }
    sortLocations();
    textarea.value = "";
    renderLocationList();
    log(`已添加 ${added} / ${lines.length} 个地点。`);
  });

  document.getElementById("btnNormalizePhotos").addEventListener("click", async () => {
    clearLog();
    try {
      log("开始：调整照片长度并连起来...");
      await normalizePhotoDurationsAndCloseGaps(getConfig());
      log("完成。\n");
    } catch (err) {
      log(`失败: ${err && err.message ? err.message : String(err)}`);
      console.error(err);
    }
  });

  document.getElementById("btnAddTransitions").addEventListener("click", async () => {
    clearLog();
    try {
      log("开始：添加 Dip to White 转场...");
      await addDipToWhiteTransitions(getConfig());
      log("完成。\n");
    } catch (err) {
      log(`失败: ${err && err.message ? err.message : String(err)}`);
      console.error(err);
    }
  });

  document.getElementById("btnAddText").addEventListener("click", async () => {
    clearLog();
    try {
      log("开始：添加文字层...");
      await addBirdTextLayers(getConfig());
      log("完成。\n");
    } catch (err) {
      log(`失败: ${err && err.message ? err.message : String(err)}`);
      console.error(err);
    }
  });

  document.getElementById("btnAddShutter").addEventListener("click", async () => {
    clearLog();
    try {
      log("开始：添加快门音效...");
      await addShutterSounds(getConfig());
      log("完成。\n");
    } catch (err) {
      log(`失败: ${err && err.message ? err.message : String(err)}`);
      console.error(err);
    }
  });

  document.getElementById("btnAddEntryFlash").addEventListener("click", async () => {
    clearLog();
    try {
      log("开始：给无视频鸟加闪白...");
      await addBirdEntryFlashTransitions(getConfig());
      log("完成。\n");
    } catch (err) {
      log(`失败: ${err && err.message ? err.message : String(err)}`);
      console.error(err);
    }
  });

  document.getElementById("btnCopyLog").addEventListener("click", async () => {
    const btn = document.getElementById("btnCopyLog");
    const prev = btn.textContent;
    const text = (logEl?.textContent) || "";
    try {
      const project = await ppro.Project.getActiveProject();
      const projectPath = project?.path;
      if (!projectPath) throw new Error("没有活动项目或项目未保存。");
      const lastSep = Math.max(projectPath.lastIndexOf("/"), projectPath.lastIndexOf("\\"));
      const projectDir = projectPath.substring(0, lastSep);
      const outPath = `${projectDir}/bird-batch-tools.log`;
      const { storage } = require("uxp");
      const parent = await storage.localFileSystem.getEntryWithUrl(`file:${projectDir}`);
      const file = await parent.createFile("bird-batch-tools.log", { overwrite: true });
      await file.write(text, { format: storage.formats.utf8 });
      btn.textContent = "已保存";
      log(`日志已保存: ${outPath}`);
    } catch (e) {
      btn.textContent = "保存失败";
      log(`保存日志失败: ${e?.message || e}`);
    }
    setTimeout(() => { btn.textContent = prev; }, 2000);
  });
}

entrypoints.setup({
  plugin: {
    create() {
      console.log("Bird Batch Tools plugin created");
    }
  },
  panels: {
    "bird-batch-tools-panel": {
      create() {
        console.log("Bird Batch Tools panel created");
      },
      show() {
        wireUiOnce();
        console.log("Bird Batch Tools panel shown");
      }
    }
  }
});
