/**
 * 书词斩 · 云端词库接口
 *
 *   GET  /api/content               —— 读取当前发布的词库（公开）
 *   POST /api/content {key, words}  —— 发布词库（需管理口令）
 *   POST /api/content {key, reset}  —— 恢复内置词库（需管理口令）
 *
 * 管理口令在下方 ADMIN_KEY 常量中设置。明文口令不会返回给前端。
 */

import { getStore } from '@edgeone/pages-blob';

const STORE = 'shucizhan-content';
const ADMIN_KEY = 'shucizhan2026';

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

function validWords(words) {
  if (!Array.isArray(words) || words.length < 1 || words.length > 5000) return false;
  return words.every(w => w && typeof w.word === 'string' && w.word.trim().length > 0);
}

export async function onRequest(context) {
  const { request } = context;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  const store = getStore({ name: STORE, consistency: 'strong' });

  try {
    if (request.method === 'GET') {
      const rec = await store.get('published', { type: 'json', consistency: 'strong' });
      if (!rec || !rec.words || !rec.words.length) {
        return json({ ok: true, exists: false, data: null });
      }
      return json({
        ok: true,
        exists: true,
        data: { words: rec.words },
        updatedAt: rec.updatedAt || 0
      });
    }

    if (request.method === 'POST') {
      const body = await request.json().catch(() => null);
      if (!body) return json({ ok: false, error: '请求格式不正确' }, 400);
      if (body.key !== ADMIN_KEY) return json({ ok: false, error: '管理口令错误' }, 403);

      const now = Date.now();
      if (body.reset === true) {
        await store.setJSON('published', { words: null, updatedAt: 0 });
        return json({ ok: true, reset: true, updatedAt: now });
      }
      if (!validWords(body.words)) {
        return json({ ok: false, error: '词库格式不正确：words 需为 1-5000 条且每条含 word 字段' }, 400);
      }
      // 统一单元名前缀，避免更新内容后单元筛选失效
      const words = body.words.map(w => {
        const u = String(w.unit || '');
        if (/^Unit\s*[1-6]$/.test(u)) return { ...w, unit: '读写教程2 ' + u };
        return w;
      });
      await store.setJSON('published', { words, updatedAt: now });
      return json({ ok: true, count: words.length, updatedAt: now });
    }

    return json({ ok: false, error: '不支持的请求方法' }, 405);
  } catch (err) {
    return json({ ok: false, error: '服务器错误：' + (err?.message || '未知错误') }, 500);
  }
}
