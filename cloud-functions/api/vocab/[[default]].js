/**
 * 书词斩 · 个人词库接口（每个用户用自己的同步码，无需管理口令）
 *
 *   GET  /api/vocab?code=<同步码>     —— 读取我的词库
 *   POST /api/vocab                    —— 保存我的词库 { code, words, clientTime, mode }
 *
 * 同步码用 SHA-256 存储，明文不落盘；不同同步码之间数据完全隔离。
 */
import { createHash } from 'node:crypto';
import { getStore } from '@edgeone/pages-blob';

const STORE = 'shucizhan-vocab';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store'
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: CORS });
}
function hash(code) {
  return createHash('sha256').update(String(code).trim().toLowerCase()).digest('hex');
}
function validCode(code) {
  if (typeof code !== 'string') return false;
  const s = code.trim();
  return s.length >= 4 && s.length <= 64 && /^[A-Za-z0-9_\-\u4e00-\u9fa5]+$/.test(s);
}
function normalize(w) {
  const s = x => String(x == null ? '' : x).trim();
  return {
    word: s(w.word), phonetic: s(w.phonetic), pos: s(w.pos),
    meaning: s(w.meaning || w.definition), definition: s(w.definition),
    example: s(w.example), exampleCn: s(w.exampleCn),
    unit: s(w.unit) || '我的词库', custom: true, source: '我的词库'
  };
}

export async function onRequest(context) {
  const { request } = context;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const url = new URL(request.url);
  const store = getStore({ name: STORE, consistency: 'strong' });

  try {
    if (request.method === 'GET') {
      const code = url.searchParams.get('code');
      if (!validCode(code)) return json({ ok: false, error: '同步码格式不正确' }, 400);
      const rec = await store.get('v_' + hash(code), { type: 'json', consistency: 'strong' });
      if (!rec) return json({ ok: true, exists: false, words: [] });
      return json({ ok: true, exists: true, words: rec.words || [], updatedAt: rec.updatedAt || 0 });
    }

    if (request.method === 'POST') {
      const body = await request.json().catch(() => null);
      if (!body || !validCode(body.code)) return json({ ok: false, error: '同步码格式不正确' }, 400);
      if (!Array.isArray(body.words) || body.words.length > 10000)
        return json({ ok: false, error: '词库格式不正确' }, 400);
      const seen = new Set(), unique = [];
      for (const w of body.words) {
        if (!w || typeof w.word !== 'string' || !w.word.trim()) continue;
        const n = normalize(w);
        const k = n.word.toLowerCase();
        if (!seen.has(k)) { seen.add(k); unique.push(n); }
      }
      const key = 'v_' + hash(body.code);
      const now = Date.now();
      const existing = await store.get(key, { type: 'json', consistency: 'strong' });
      let finalWords = unique;
      if (existing && Array.isArray(existing.words) && body.mode !== 'replace' && (existing.updatedAt || 0) > (Number(body.clientTime) || 0)) {
        const map = new Map();
        existing.words.forEach(w => map.set(String(w.word).toLowerCase(), normalize(w)));
        unique.forEach(w => map.set(w.word.toLowerCase(), w));
        finalWords = Array.from(map.values());
      }
      await store.setJSON(key, { words: finalWords, updatedAt: now });
      return json({ ok: true, count: finalWords.length, words: finalWords, updatedAt: now });
    }

    return json({ ok: false, error: '不支持的请求方法' }, 405);
  } catch (err) {
    return json({ ok: false, error: '服务器错误：' + (err?.message || '未知错误') }, 500);
  }
}
