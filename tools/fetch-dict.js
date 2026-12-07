/* 批量补全所有单词的有道词典数据：例句 / 词根 / 同根 / 同义 / 词源 / 图片 / 原声
   用法：node tools/fetch-dict.js [输出文件]
   输出默认写回 dict-cache.json（服务端 /api/dict 的直接数据源） */
const fs = require('fs');
const https = require('https');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DICT_VER = 2;
const OUT = path.resolve(ROOT, process.argv[2] || 'dict-cache.json');
const CONC = 8;

// 加载词表
const code = fs.readFileSync(path.join(ROOT, 'data.js'), 'utf8').replace('window.WORD_DATA', 'global.WORD_DATA');
eval(code);
const words = [...new Set(global.WORD_DATA.words.map(w => String(w.word || '').trim()))].filter(Boolean);
console.log('词表单词数：', words.length);

let cache = {};
try { cache = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (_) {}

function stripTags(s) { return String(s || '').replace(/<[^>]+>/g, ''); }

function parseDict(word, d) {
  const out = { v: DICT_VER, word, pic: '', sentences: [], usphone: '', ukphone: '', exam: [], syno: [], rels: [], etym: '', ee: [], media: [], wfs: [] };
  const pics = d && d.pic_dict && d.pic_dict.pic;
  if (Array.isArray(pics) && pics.length) out.pic = String(pics[0].image || pics[0].url || '').replace(/\?$/, '');
  const sp = d && d.blng_sents_part && d.blng_sents_part['sentence-pair'];
  if (Array.isArray(sp)) for (const it of sp) {
    const en = stripTags(it['sentence-eng'] || it.sentence || '').trim();
    const cn = stripTags(it['sentence-translation'] || '').trim();
    if (en && cn) out.sentences.push({ en, cn });
    if (out.sentences.length >= 5) break;
  }
  const ec = d && d.ec;
  if (ec && Array.isArray(ec.word) && ec.word.length) {
    out.usphone = ec.word[0].usphone || '';
    out.ukphone = ec.word[0].ukphone || '';
    const wfs = ec.word[0].wfs;
    if (Array.isArray(wfs)) for (const f of wfs) {
      if (f && f.wf && f.wf.name && f.wf.value) out.wfs.push({ name: String(f.wf.name), value: String(f.wf.value) });
      if (out.wfs.length >= 8) break;
    }
  }
  if (ec && Array.isArray(ec.exam_type)) out.exam = ec.exam_type.slice(0, 6).map(String);
  const synos = d && d.syno && d.syno.synos;
  if (Array.isArray(synos)) for (const g of synos) {
    const s = g && g.syno; if (!s) continue;
    const ws = Array.isArray(s.ws) ? s.ws.map(x => x && x.w).filter(Boolean).slice(0, 6) : [];
    if (ws.length) out.syno.push({ pos: String(s.pos || ''), words: ws, tran: String(s.tran || '') });
    if (out.syno.length >= 3) break;
  }
  const rels = d && d.rel_word && d.rel_word.rels;
  if (Array.isArray(rels)) for (const g of rels) {
    const r = g && g.rel; if (!r || !Array.isArray(r.words)) continue;
    const ws = [];
    for (const x of r.words) { if (x && x.word) ws.push({ word: String(x.word), tran: stripTags(x.tran || '').trim() }); if (ws.length >= 8) break; }
    if (ws.length) out.rels.push({ pos: String(r.pos || ''), words: ws });
    if (out.rels.length >= 4) break;
  }
  const ety = d && d.etym && d.etym.etyms;
  const zh = ety && Array.isArray(ety.zh) ? ety.zh : (ety && Array.isArray(ety.en) ? ety.en : []);
  for (const e of zh) if (e && e.value) { out.etym = String(e.value).replace(/\s*\n\s*/g, '\n').trim(); break; }
  const eeTrs = d && d.ee && d.ee.word && d.ee.word.trs;
  if (Array.isArray(eeTrs)) for (const g of eeTrs) {
    if (!g || !Array.isArray(g.tr)) continue;
    const defs = [];
    for (const t of g.tr) { const l = t && t.l && t.l.i; if (typeof l === 'string' && l) defs.push(l); if (defs.length >= 2) break; }
    if (defs.length) out.ee.push({ pos: String(g.pos || ''), defs });
    if (out.ee.length >= 3) break;
  }
  const ms = d && d.media_sents_part && d.media_sents_part.sent;
  if (Array.isArray(ms)) for (const it of ms) {
    const eng = stripTags(it.eng || '').trim(); if (!eng) continue;
    const sn = it.snippets && Array.isArray(it.snippets.snippet) ? it.snippets.snippet[0] : null;
    const url = sn && sn.streamUrl ? String(sn.streamUrl) : ''; if (!url) continue;
    out.media.push({ en: eng, audio: url, source: String((sn && sn.source) || ''), dur: Number((sn && sn.duration) || 0) });
    if (out.media.length >= 3) break;
  }
  return out;
}

function fetchDict(word, retry = 2) {
  const dicts = encodeURIComponent(JSON.stringify({ count: 99, dicts: [['ec', 'blng_sents_part', 'pic_dict', 'rel_word', 'etym', 'syno', 'ee', 'media_sents_part', 'word_form']] }));
  const url = 'https://dict.youdao.com/jsonapi?xmlVersion=5.1&client=mobile&q=' + encodeURIComponent(word) + '&dicts=' + dicts;
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
        'Referer': 'https://dict.youdao.com/', 'Accept': 'application/json'
      }, timeout: 12000
    }, r => {
      if (r.statusCode !== 200) { r.resume(); return reject(new Error('HTTP ' + r.statusCode)); }
      const chunks = []; r.on('data', c => chunks.push(c));
      r.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', e => {
      if (retry > 0) setTimeout(() => fetchDict(word, retry - 1).then(resolve, reject), 600 * (3 - retry));
      else reject(e);
    });
  });
}

function useful(v) {
  return v && v.v === DICT_VER && (v.sentences.length || v.rels.length || v.syno.length || v.etym || v.pic);
}

(async () => {
  const todo = words.filter(w => !useful(cache[w.toLowerCase()]));
  console.log('需要抓取：', todo.length, '/', words.length);
  let i = 0, ok = 0, fail = 0;
  async function worker() {
    while (i < todo.length) {
      const w = todo[i++];
      try {
        const d = await fetchDict(w);
        const parsed = parseDict(w, d);
        cache[w.toLowerCase()] = parsed;
        ok++;
      } catch (e) {
        fail++;
        if (!cache[w.toLowerCase()]) cache[w.toLowerCase()] = { v: DICT_VER, word: w, pic: '', sentences: [], usphone: '', ukphone: '', exam: [], syno: [], rels: [], etym: '', ee: [], media: [], wfs: [], failed: true };
      }
      if ((ok + fail) % 20 === 0) {
        fs.writeFileSync(OUT, JSON.stringify(cache));
        console.log('进度', ok + fail, '/', todo.length, '成功', ok, '失败', fail);
      }
    }
  }
  await Promise.all(Array.from({ length: CONC }, worker));
  fs.writeFileSync(OUT, JSON.stringify(cache));
  const cov = { pic: 0, sentences: 0, rels: 0, syno: 0, etym: 0, media: 0 };
  words.forEach(w => { const v = cache[w.toLowerCase()] || {}; Object.keys(cov).forEach(k => { if (v[k] && (!Array.isArray(v[k]) || v[k].length)) cov[k]++; }); });
  console.log('完成：成功', ok, '失败', fail);
  console.log('覆盖：', cov, '总计', words.length);
})();
