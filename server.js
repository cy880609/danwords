/* 书词破 · 单端口服务：静态站点 + 跨设备同步 + 云端词库 */
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const DATA_FILE = path.join(ROOT, 'sync-data.json');
const CONTENT_FILE = path.join(ROOT, 'content-data.json');
const VOCAB_FILE = path.join(ROOT, 'vocab-data.json');
const DICT_CACHE_FILE = path.join(ROOT, 'dict-cache.json');
const ADMIN_KEY = 'shucizhan2026';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip'
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store'
};

function readJson(file, fallback) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) { return fallback; }
}
function writeJson(file, obj) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj), 'utf8');
  fs.renameSync(tmp, file);
}
function send(res, body, status = 200, type = 'application/json; charset=utf-8') {
  res.writeHead(status, Object.assign({}, CORS, { 'Content-Type': type }));
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function hash(code) {
  return createHash('sha256').update(String(code).trim().toLowerCase()).digest('hex');
}
function validCode(code) {
  return typeof code === 'string' && /^[A-Za-z0-9_\-\u4e00-\u9fa5]{4,64}$/.test(code.trim());
}
function max(a = 0, b = 0) { return Math.max(Number(a) || 0, Number(b) || 0); }

/* 合并两份学习进度：计数取较大值，收藏取并集 */
function mergeState(cloud, local) {
  const out = { settings: {}, prog: {}, history: {}, lastStudyDate: '' };
  out.settings = Object.assign({}, cloud && cloud.settings || {}, local && local.settings || {});
  const prog = Object.assign({}, cloud && cloud.prog || {});
  for (const [w, pv] of Object.entries(local && local.prog || {})) {
    if (!prog[w]) { prog[w] = pv; continue; }
    prog[w] = {
      level: max(pv.level, prog[w].level), due: max(pv.due, prog[w].due),
      seen: max(pv.seen, prog[w].seen), correct: max(pv.correct, prog[w].correct),
      wrong: max(pv.wrong, prog[w].wrong), starred: !!(pv.starred || prog[w].starred),
      last: max(pv.last, prog[w].last)
    };
  }
  out.prog = prog;
  const hist = Object.assign({}, cloud && cloud.history || {});
  for (const [d, hv] of Object.entries(local && local.history || {})) {
    if (!hist[d]) { hist[d] = hv; continue; }
    hist[d] = {
      learned: max(hv.learned, hist[d].learned),
      quiz: max(hv.quiz, hist[d].quiz),
      correct: max(hv.correct, hist[d].correct)
    };
  }
  out.history = hist;
  out.lastStudyDate = (local && local.lastStudyDate || '') > (cloud && cloud.lastStudyDate || '')
    ? local.lastStudyDate : (cloud && cloud.lastStudyDate || '');
  return out;
}

async function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > 12 * 1024 * 1024) { reject(new Error('数据过大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function handleSync(req, res, url) {
  const store = readJson(DATA_FILE, {});
  if (req.method === 'GET') {
    const code = url.searchParams.get('code');
    if (!validCode(code)) return send(res, { ok: false, error: '同步码格式不正确' }, 400);
    const rec = store['u_' + hash(code)];
    if (!rec) return send(res, { ok: true, exists: false, data: null });
    return send(res, { ok: true, exists: true, data: rec.data, updatedAt: rec.updatedAt });
  }
  if (req.method === 'POST') {
    return readBody(req).then(body => {
      if (!body || !validCode(body.code)) return send(res, { ok: false, error: '同步码格式不正确' }, 400);
      if (!body.data || typeof body.data !== 'object') return send(res, { ok: false, error: '数据格式不正确' }, 400);
      const key = 'u_' + hash(body.code);
      const now = Date.now();
      const existing = store[key];
      let finalData = body.data, merged = false;
      if (existing && existing.data) {
        const cloudTime = existing.updatedAt || 0;
        const localTime = Number(body.clientTime) || now;
        if (body.mode === 'replace' && localTime >= cloudTime) {
          finalData = body.data;
        } else {
          finalData = mergeState(existing.data, body.data);
          merged = true;
        }
      }
      store[key] = { data: finalData, updatedAt: now };
      writeJson(DATA_FILE, store);
      return send(res, { ok: true, merged, updatedAt: now });
    }).catch(e => send(res, { ok: false, error: e.message }, 400));
  }
  return send(res, { ok: false, error: '不支持的请求方法' }, 405);
}

function handleContent(req, res, url) {
  const store = readJson(CONTENT_FILE, { words: null, updatedAt: 0 });
  if (req.method === 'GET') {
    if (!store.words || !store.words.length) return send(res, { ok: true, exists: false, data: null });
    return send(res, { ok: true, exists: true, data: { words: store.words }, updatedAt: store.updatedAt });
  }
  if (req.method === 'POST') {
    return readBody(req).then(body => {
      if (!body || body.key !== ADMIN_KEY) return send(res, { ok: false, error: '管理口令错误' }, 403);
      const now = Date.now();
      if (body.reset === true) {
        writeJson(CONTENT_FILE, { words: null, updatedAt: 0 });
        return send(res, { ok: true, reset: true, updatedAt: now });
      }
      const words = body.words;
      if (!Array.isArray(words) || words.length < 1 || words.length > 5000 ||
          !words.every(w => w && typeof w.word === 'string' && w.word.trim())) {
        return send(res, { ok: false, error: '词库格式不正确：words 需为 1-5000 条且每条含 word 字段' }, 400);
      }
      const normalized = words.map(w => {
        const u = String(w.unit || '');
        return /^Unit\s*[1-6]$/.test(u) ? Object.assign({}, w, { unit: '读写教程2 ' + u }) : w;
      });
      writeJson(CONTENT_FILE, { words: normalized, updatedAt: now });
      return send(res, { ok: true, count: normalized.length, updatedAt: now });
    }).catch(e => send(res, { ok: false, error: e.message }, 400));
  }
  return send(res, { ok: false, error: '不支持的请求方法' }, 405);
}

/* 个人词库：每个同步码一份，用户无需任何管理口令即可导入自己的词 */
function normalizeVocabWord(w) {
  const s = x => String(x == null ? '' : x).trim();
  return {
    word: s(w.word), phonetic: s(w.phonetic), pos: s(w.pos),
    meaning: s(w.meaning || w.definition), definition: s(w.definition),
    example: s(w.example), exampleCn: s(w.exampleCn),
    unit: s(w.unit) || '我的词库', custom: true, source: '我的词库'
  };
}
function handleVocab(req, res, url) {
  const store = readJson(VOCAB_FILE, {});
  if (req.method === 'GET') {
    const code = url.searchParams.get('code');
    if (!validCode(code)) return send(res, { ok: false, error: '同步码格式不正确' }, 400);
    const rec = store['v_' + hash(code)];
    if (!rec) return send(res, { ok: true, exists: false, words: [] });
    return send(res, { ok: true, exists: true, words: rec.words || [], updatedAt: rec.updatedAt });
  }
  if (req.method === 'POST') {
    return readBody(req).then(body => {
      if (!body || !validCode(body.code)) return send(res, { ok: false, error: '同步码格式不正确' }, 400);
      if (!Array.isArray(body.words) || body.words.length > 10000)
        return send(res, { ok: false, error: '词库格式不正确' }, 400);
      const words = body.words
        .filter(w => w && typeof w.word === 'string' && w.word.trim())
        .map(normalizeVocabWord);
      const seen = new Set(), unique = [];
      for (const w of words) {
        const k = w.word.toLowerCase();
        if (!seen.has(k)) { seen.add(k); unique.push(w); }
      }
      const key = 'v_' + hash(body.code);
      const now = Date.now();
      const existing = store[key];
      let finalWords = unique;
      if (existing && Array.isArray(existing.words) && body.mode !== 'replace' && (existing.updatedAt || 0) > (Number(body.clientTime) || 0)) {
        const map = new Map();
        existing.words.forEach(w => map.set(String(w.word).toLowerCase(), normalizeVocabWord(w)));
        unique.forEach(w => map.set(w.word.toLowerCase(), w));
        finalWords = Array.from(map.values());
      }
      store[key] = { words: finalWords, updatedAt: now };
      writeJson(VOCAB_FILE, store);
      return send(res, { ok: true, count: finalWords.length, words: finalWords, updatedAt: now });
    }).catch(e => send(res, { ok: false, error: e.message }, 400));
  }
  return send(res, { ok: false, error: '不支持的请求方法' }, 405);
}

/* ==================== 词典增强：配图 + 双语例句（代理有道，服务端缓存） ==================== */
let dictMem = readJson(DICT_CACHE_FILE, {}) || {};
let dictWriteTimer = null;
function scheduleDictFlush() {
  if (dictWriteTimer) return;
  dictWriteTimer = setTimeout(() => {
    dictWriteTimer = null;
    try { writeJson(DICT_CACHE_FILE, dictMem); } catch (_) {}
  }, 4000);
}
function stripTags(s) { return String(s || '').replace(/<[^>]+>/g, ''); }

const DICT_VER = 2;   // 缓存结构版本，升级后旧缓存自动重新抓取

function parseDict(word, d) {
  const out = {
    v: DICT_VER, word: word, pic: '', sentences: [], usphone: '', ukphone: '',
    exam: [], syno: [], rels: [], etym: '', ee: [], media: [], wfs: []
  };
  const pics = d && d.pic_dict && d.pic_dict.pic;
  if (Array.isArray(pics) && pics.length) out.pic = String(pics[0].image || pics[0].url || '').replace(/\?$/, '');

  // 双语例句
  const sp = d && d.blng_sents_part && d.blng_sents_part['sentence-pair'];
  if (Array.isArray(sp)) {
    for (const it of sp) {
      const en = stripTags(it['sentence-eng'] || it.sentence || '').trim();
      const cn = stripTags(it['sentence-translation'] || '').trim();
      if (en && cn) out.sentences.push({ en: en, cn: cn });
      if (out.sentences.length >= 5) break;
    }
  }

  // 音标 + 考试标签 + 词形变化
  const ec = d && d.ec;
  if (ec && Array.isArray(ec.word) && ec.word.length) {
    out.usphone = ec.word[0].usphone || '';
    out.ukphone = ec.word[0].ukphone || '';
    const wfs = ec.word[0].wfs;
    if (Array.isArray(wfs)) {
      for (const f of wfs) {
        if (f && f.wf && f.wf.name && f.wf.value) out.wfs.push({ name: String(f.wf.name), value: String(f.wf.value) });
        if (out.wfs.length >= 8) break;
      }
    }
  }
  if (ec && Array.isArray(ec.exam_type)) out.exam = ec.exam_type.slice(0, 6).map(String);

  // 同义词
  const synos = d && d.syno && d.syno.synos;
  if (Array.isArray(synos)) {
    for (const g of synos) {
      const s = g && g.syno; if (!s) continue;
      const ws = Array.isArray(s.ws) ? s.ws.map(x => x && x.w).filter(Boolean).slice(0, 6) : [];
      if (ws.length) out.syno.push({ pos: String(s.pos || ''), words: ws, tran: String(s.tran || '') });
      if (out.syno.length >= 3) break;
    }
  }

  // 同根词 / 派生词
  const rels = d && d.rel_word && d.rel_word.rels;
  if (Array.isArray(rels)) {
    for (const g of rels) {
      const r = g && g.rel; if (!r || !Array.isArray(r.words)) continue;
      const ws = [];
      for (const x of r.words) {
        if (x && x.word) ws.push({ word: String(x.word), tran: stripTags(x.tran || '').trim() });
        if (ws.length >= 8) break;
      }
      if (ws.length) out.rels.push({ pos: String(r.pos || ''), words: ws });
      if (out.rels.length >= 4) break;
    }
  }

  // 词源（记忆法）
  const ety = d && d.etym && d.etym.etyms;
  const zh = ety && Array.isArray(ety.zh) ? ety.zh : (ety && Array.isArray(ety.en) ? ety.en : []);
  for (const e of zh) {
    if (e && e.value) { out.etym = String(e.value).replace(/\s*\n\s*/g, '\n').trim(); break; }
  }

  // 英英释义（WordNet）
  const eeTrs = d && d.ee && d.ee.word && d.ee.word.trs;
  if (Array.isArray(eeTrs)) {
    for (const g of eeTrs) {
      if (!g || !Array.isArray(g.tr)) continue;
      const defs = [];
      for (const t of g.tr) {
        const l = t && t.l && t.l.i;
        if (typeof l === 'string' && l) defs.push(l);
        if (defs.length >= 2) break;
      }
      if (defs.length) out.ee.push({ pos: String(g.pos || ''), defs: defs });
      if (out.ee.length >= 3) break;
    }
  }

  // 原声例句（VOA/BBC 等，带真实音频）
  const ms = d && d.media_sents_part && d.media_sents_part.sent;
  if (Array.isArray(ms)) {
    for (const it of ms) {
      const eng = stripTags(it.eng || '').trim();
      if (!eng) continue;
      const sn = it.snippets && Array.isArray(it.snippets.snippet) ? it.snippets.snippet[0] : null;
      const url = sn && sn.streamUrl ? String(sn.streamUrl) : '';
      if (!url) continue;
      out.media.push({ en: eng, audio: url, source: String((sn && sn.source) || ''), dur: Number((sn && sn.duration) || 0) });
      if (out.media.length >= 3) break;
    }
  }
  return out;
}

function fetchDict(word) {
  const dicts = encodeURIComponent(JSON.stringify({
    count: 99,
    dicts: [['ec', 'blng_sents_part', 'pic_dict', 'rel_word', 'etym', 'syno', 'ee', 'media_sents_part', 'word_form']]
  }));
  const url = 'https://dict.youdao.com/jsonapi?xmlVersion=5.1&client=mobile&q=' +
    encodeURIComponent(word) + '&dicts=' + dicts;
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
        'Referer': 'https://dict.youdao.com/',
        'Accept': 'application/json'
      },
      timeout: 8000
    }, (r) => {
      if (r.statusCode !== 200) { r.resume(); return reject(new Error('词典服务返回 ' + r.statusCode)); }
      const chunks = [];
      r.on('data', c => chunks.push(c));
      r.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch (e) { reject(new Error('词典数据解析失败')); }
      });
    });
    req.on('timeout', () => { req.destroy(new Error('词典服务超时')); });
    req.on('error', reject);
  });
}

function handleDict(req, res, url) {
  const word = String(url.searchParams.get('q') || '').trim();
  if (!word || word.length > 60) return send(res, { ok: false, error: '缺少单词' }, 400);
  if (!/^[A-Za-z][A-Za-z'’\-. ]*$/.test(word)) return send(res, { ok: true, v: DICT_VER, word: word, pic: '', sentences: [] });
  const key = word.toLowerCase();
  const hit = dictMem[key];
  if (hit && hit.v === DICT_VER && (hit.pic || (hit.sentences && hit.sentences.length))) {
    return send(res, Object.assign({ ok: true, cached: true }, hit));
  }
  fetchDict(word).then(d => {
    const parsed = parseDict(word, d);
    dictMem[key] = parsed;
    scheduleDictFlush();
    send(res, Object.assign({ ok: true, cached: false }, parsed));
  }).catch(e => {
    send(res, { ok: false, word: word, pic: '', sentences: [], error: e.message }, 200);
  });
}

function serveStatic(res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  rel = rel.replace(/^\/+/, '');
  const file = path.resolve(ROOT, rel);
  if (!file.startsWith(ROOT)) return send(res, 'Forbidden', 403, 'text/plain; charset=utf-8');
  fs.readFile(file, (err, data) => {
    if (err) {
      // SPA 回退
      fs.readFile(path.join(ROOT, 'index.html'), (e2, html) => {
        if (e2) return send(res, 'Not Found', 404, 'text/plain; charset=utf-8');
        send(res, html, 200, MIME['.html']);
      });
      return;
    }
    // OCR 资源体积大且很少变动，单独给长缓存，避免每次查词都重新下载
    if (pathname.indexOf('/ocr/') === 0) {
      const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, Object.assign({}, CORS, {
        'Content-Type': type,
        'Cache-Control': 'public, max-age=31536000, immutable'
      }));
      res.end(data);
      return;
    }
    send(res, data, 200, MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS); res.end(); return;
  }
  try {
    if (url.pathname === '/api/sync' || url.pathname.startsWith('/api/sync/')) return handleSync(req, res, url);
    if (url.pathname === '/api/content' || url.pathname.startsWith('/api/content/')) return handleContent(req, res, url);
    if (url.pathname === '/api/vocab' || url.pathname.startsWith('/api/vocab/')) return handleVocab(req, res, url);
    if (url.pathname === '/api/dict' || url.pathname.startsWith('/api/dict/')) return handleDict(req, res, url);
    if (url.pathname.startsWith('/api/')) return send(res, { ok: false, error: 'Not Found' }, 404);
    return serveStatic(res, url.pathname);
  } catch (e) {
    return send(res, { ok: false, error: '服务器错误：' + e.message }, 500);
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('书词破服务已启动，端口 ' + PORT);
});
