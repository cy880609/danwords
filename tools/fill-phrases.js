/* 为 13 个带占位符的短语补齐词典数据：用去掉占位符后的核心短语查询有道 */
const fs = require('fs');
const https = require('https');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const cacheFile = path.join(ROOT, 'dict-cache.json');
const cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));

const PAIRS = {
  'focus (sth.) on': 'focus on',
  'get hold of sth.': 'get hold of',
  'in a bid to do sth.': 'in a bid to',
  'launch sb. on sth.': 'launch on',
  'turn to sb./sth.': 'turn to',
  'be entrusted to do sth.': 'be entrusted to',
  'miss the key window for sth.': 'key window',
  'pass sth. down': 'pass down',
  'filter sth. out': 'filter out',
  'hide sth. from sb.': 'hide from',
  'lose interest in sth.': 'lose interest in',
  'shrug sth. off': 'shrug off',
  'urge sb. to do sth.': 'urge to do'
};

function stripTags(s) { return String(s || '').replace(/<[^>]+>/g, ''); }
function parse(word, d) {
  const out = { v: 2, word, pic: '', sentences: [], usphone: '', ukphone: '', exam: [], syno: [], rels: [], etym: '', ee: [], media: [], wfs: [] };
  const pics = d && d.pic_dict && d.pic_dict.pic;
  if (Array.isArray(pics) && pics.length) out.pic = String(pics[0].image || pics[0].url || '').replace(/\?$/, '');
  const sp = d && d.blng_sents_part && d.blng_sents_part['sentence-pair'];
  if (Array.isArray(sp)) for (const it of sp) {
    const en = stripTags(it['sentence-eng'] || '').trim(), cn = stripTags(it['sentence-translation'] || '').trim();
    if (en && cn) out.sentences.push({ en, cn });
    if (out.sentences.length >= 5) break;
  }
  const ec = d && d.ec;
  if (ec && Array.isArray(ec.word) && ec.word.length) {
    out.usphone = ec.word[0].usphone || ''; out.ukphone = ec.word[0].ukphone || '';
    const wfs = ec.word[0].wfs;
    if (Array.isArray(wfs)) for (const f of wfs) { if (f && f.wf && f.wf.name && f.wf.value) out.wfs.push({ name: String(f.wf.name), value: String(f.wf.value) }); if (out.wfs.length >= 8) break; }
  }
  if (ec && Array.isArray(ec.exam_type)) out.exam = ec.exam_type.slice(0, 6).map(String);
  const synos = d && d.syno && d.syno.synos;
  if (Array.isArray(synos)) for (const g of synos) { const s = g && g.syno; if (!s) continue; const ws = Array.isArray(s.ws) ? s.ws.map(x => x && x.w).filter(Boolean).slice(0, 6) : []; if (ws.length) out.syno.push({ pos: String(s.pos || ''), words: ws, tran: String(s.tran || '') }); if (out.syno.length >= 3) break; }
  const rels = d && d.rel_word && d.rel_word.rels;
  if (Array.isArray(rels)) for (const g of rels) { const r = g && g.rel; if (!r || !Array.isArray(r.words)) continue; const ws = []; for (const x of r.words) { if (x && x.word) ws.push({ word: String(x.word), tran: stripTags(x.tran || '').trim() }); if (ws.length >= 8) break; } if (ws.length) out.rels.push({ pos: String(r.pos || ''), words: ws }); if (out.rels.length >= 4) break; }
  const ety = d && d.etym && d.etym.etyms;
  const zh = ety && Array.isArray(ety.zh) ? ety.zh : (ety && Array.isArray(ety.en) ? ety.en : []);
  for (const e of zh) if (e && e.value) { out.etym = String(e.value).replace(/\s*\n\s*/g, '\n').trim(); break; }
  const eeTrs = d && d.ee && d.ee.word && d.ee.word.trs;
  if (Array.isArray(eeTrs)) for (const g of eeTrs) { if (!g || !Array.isArray(g.tr)) continue; const defs = []; for (const t of g.tr) { const l = t && t.l && t.l.i; if (typeof l === 'string' && l) defs.push(l); if (defs.length >= 2) break; } if (defs.length) out.ee.push({ pos: String(g.pos || ''), defs }); if (out.ee.length >= 3) break; }
  const ms = d && d.media_sents_part && d.media_sents_part.sent;
  if (Array.isArray(ms)) for (const it of ms) { const eng = stripTags(it.eng || '').trim(); if (!eng) continue; const sn = it.snippets && Array.isArray(it.snippets.snippet) ? it.snippets.snippet[0] : null; const url = sn && sn.streamUrl ? String(sn.streamUrl) : ''; if (!url) continue; out.media.push({ en: eng, audio: url, source: String((sn && sn.source) || ''), dur: Number((sn && sn.duration) || 0) }); if (out.media.length >= 3) break; }
  return out;
}
function fetch(word) {
  const dicts = encodeURIComponent(JSON.stringify({ count: 99, dicts: [['ec', 'blng_sents_part', 'pic_dict', 'rel_word', 'etym', 'syno', 'ee', 'media_sents_part', 'word_form']] }));
  const url = 'https://dict.youdao.com/jsonapi?xmlVersion=5.1&client=mobile&q=' + encodeURIComponent(word) + '&dicts=' + dicts;
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148', 'Referer': 'https://dict.youdao.com/', 'Accept': 'application/json' }, timeout: 12000 }, r => {
      const chunks = []; r.on('data', c => chunks.push(c));
      r.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}
(async () => {
  for (const [phrase, query] of Object.entries(PAIRS)) {
    try {
      const d = await fetch(query);
      const parsed = parse(phrase, d);
      parsed.query = query;
      cache[phrase.toLowerCase()] = parsed;
      console.log(phrase, '<-', query, 'sent', parsed.sentences.length, 'rels', parsed.rels.length, 'syno', parsed.syno.length);
    } catch (e) { console.log('FAIL', phrase, e.message); }
  }
  fs.writeFileSync(cacheFile, JSON.stringify(cache));
  fs.writeFileSync(path.join(ROOT, 'dict-data.js'), 'window.DICT_DATA = ' + JSON.stringify(cache) + ';\n');
  console.log('saved', fs.statSync(cacheFile).size, 'bytes');
})();
