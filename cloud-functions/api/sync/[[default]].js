/**
 * 书词斩 · 跨设备同步 API
 * 基于 EdgeOne Cloud Functions + Blob 存储（强一致）
 *
 * 接口（同源相对路径 /api/sync）：
 *   GET  /api/sync?code=<同步码>          —— 拉取云端进度
 *   POST /api/sync                         —— 上传进度 { code, data, clientTime }
 *   GET  /api/sync/check?code=<同步码>     —— 检查同步码是否已有数据
 *
 * 身份：用户自设同步码，key 用 SHA-256 哈希，明文码不落存储。
 */

import { createHash } from 'node:crypto';
import { getStore } from '@edgeone/pages-blob';

const STORE = 'danwords-progress';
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

/** 合并两份学习数据：prog/history 取并集，同字段取更"强"的值 */
function mergeState(cloud, local) {
  const out = { settings: {}, prog: {}, history: {}, lastStudyDate: '' };
  const pick = (a, b) => {
    // 取更完整/更新的一方
    if (!a) return b;
    if (!b) return a;
    const sa = JSON.stringify(a).length, sb = JSON.stringify(b).length;
    return sb > sa ? b : a;
  };
  out.settings = Object.assign({}, cloud?.settings || {}, local?.settings || {});

  const prog = Object.assign({}, cloud?.prog || {});
  for (const [w, pv] of Object.entries(local?.prog || {})) {
    if (!prog[w]) { prog[w] = pv; continue; }
    prog[w] = {
      level: Math.max(pv.level || 0, prog[w].level || 0),
      due: Math.max(pv.due || 0, prog[w].due || 0),
      seen: Math.max(pv.seen || 0, prog[w].seen || 0),
      correct: Math.max(pv.correct || 0, prog[w].correct || 0),
      wrong: Math.max(pv.wrong || 0, prog[w].wrong || 0),
      starred: !!(pv.starred || prog[w].starred),
      last: Math.max(pv.last || 0, prog[w].last || 0)
    };
  }
  out.prog = prog;

  const hist = Object.assign({}, cloud?.history || {});
  for (const [d, hv] of Object.entries(local?.history || {})) {
    if (!hist[d]) { hist[d] = hv; continue; }
    hist[d] = {
      learned: Math.max(hv.learned || 0, hist[d].learned || 0),
      quiz: Math.max(hv.quiz || 0, hist[d].quiz || 0),
      correct: Math.max(hv.correct || 0, hist[d].correct || 0)
    };
  }
  out.history = hist;
  out.lastStudyDate = (local?.lastStudyDate || '') > (cloud?.lastStudyDate || '')
    ? local.lastStudyDate : (cloud?.lastStudyDate || '');
  return out;
}

export async function onRequest(context) {
  const { request } = context;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  const url = new URL(request.url);
  const store = getStore({ name: STORE, consistency: 'strong' });

  try {
    // 检查同步码是否已有云端数据
    if (url.pathname.endsWith('/check')) {
      const code = url.searchParams.get('code');
      if (!validCode(code)) return json({ ok: false, error: '同步码格式不正确（4-64位字母数字或中文）' }, 400);
      const rec = await store.get('u_' + hash(code), { type: 'json', consistency: 'strong' });
      return json({ ok: true, exists: !!rec, updatedAt: rec?.updatedAt || 0 });
    }

    // 拉取
    if (request.method === 'GET') {
      const code = url.searchParams.get('code');
      if (!validCode(code)) return json({ ok: false, error: '同步码格式不正确' }, 400);
      const rec = await store.get('u_' + hash(code), { type: 'json', consistency: 'strong' });
      if (!rec) return json({ ok: true, exists: false, data: null });
      return json({ ok: true, exists: true, data: rec.data, updatedAt: rec.updatedAt });
    }

    // 上传（带合并）
    if (request.method === 'POST') {
      const body = await request.json().catch(() => null);
      if (!body || !validCode(body.code)) return json({ ok: false, error: '同步码格式不正确' }, 400);
      if (!body.data || typeof body.data !== 'object') return json({ ok: false, error: '数据格式不正确' }, 400);

      const key = 'u_' + hash(body.code);
      const now = Date.now();
      const existing = await store.get(key, { type: 'json', consistency: 'strong' });

      // 若云端数据比本地更新且本次不是强制覆盖，先合并避免丢失
      let finalData = body.data;
      let merged = false;
      if (existing && existing.data) {
        const cloudTime = existing.updatedAt || 0;
        const localTime = Number(body.clientTime) || now;
        if (body.mode === 'merge' || cloudTime > localTime) {
          finalData = mergeState(existing.data, body.data);
          merged = true;
        } else if (body.mode === 'replace') {
          finalData = body.data;
        } else {
          finalData = mergeState(existing.data, body.data);
          merged = true;
        }
      }

      await store.setJSON(key, { data: finalData, updatedAt: now });
      return json({ ok: true, merged, updatedAt: now });
    }

    return json({ ok: false, error: '不支持的请求方法' }, 405);
  } catch (err) {
    return json({ ok: false, error: '服务器错误：' + (err?.message || '未知错误') }, 500);
  }
}
