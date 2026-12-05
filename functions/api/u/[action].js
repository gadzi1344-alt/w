// /api/u/{me,config,tg,tglogin,logout,listen,featured,fp_save,fp_delete}
// Вход только через Telegram (Mini App или Telegram Login Widget). Пароли и ручная регистрация не нужны.
// Переменные: TG_BOT_TOKEN, TG_BOT_USERNAME, ADMIN_TG (username или id админов через запятую, по умолчанию bibnaq).

const json = (d, s = 200, h = {}) =>
  new Response(JSON.stringify(d), {
    status: s,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...h },
  });

const te = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const rnd = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha = async (s) => hex(await crypto.subtle.digest('SHA-256', te.encode(s)));
const now = () => Math.floor(Date.now() / 1000);

async function hmac(key, msg) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, te.encode(msg)));
}
const safeEq = (a, b) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};
const byKey = ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0);

// Mini App: проверяем подпись initData (https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app)
async function checkWebApp(initData, token) {
  const p = new URLSearchParams(String(initData || ''));
  const hash = p.get('hash');
  if (!hash) return null;
  p.delete('hash');
  const dcs = [...p.entries()].sort(byKey).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = await hmac(te.encode('WebAppData'), token);
  if (!safeEq(hex(await hmac(secret, dcs)), hash)) return null;
  if (now() - Number(p.get('auth_date') || 0) > 86400) return null;
  try { return JSON.parse(p.get('user')); } catch (_) { return null; }
}

// Telegram Login Widget (вход из обычного браузера)
async function checkWidget(obj, token) {
  const { hash, ...rest } = obj || {};
  if (!hash) return null;
  const dcs = Object.entries(rest).sort(byKey).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(token)));
  if (!safeEq(hex(await hmac(secret, dcs)), String(hash))) return null;
  if (now() - Number(rest.auth_date || 0) > 86400) return null;
  return rest;
}

import { initDb } from '../../lib/db.js';
import { collectStats } from '../../lib/stats.js';

// Санитизация личных данных: режем размеры, отбрасываем мусор
function cleanSync(d) {
  const arr = (x, n) => (Array.isArray(x) ? x.slice(0, n) : []);
  const track = (t) => {
    if (!t || t.id == null) return null;
    const artists = typeof t.artists === 'string'
      ? t.artists.slice(0, 200)
      : arr(t.artists, 10).map((a) => ({ id: String(a?.id ?? ''), name: String(a?.name || '').slice(0, 100) }));
    return {
      id: String(t.id).slice(0, 64), title: String(t.title || '').slice(0, 200), artists,
      duration: Number(t.duration) || 0, cover: String(t.cover || '').slice(0, 500),
    };
  };
  const tracks = (x, n) => arr(x, n).map(track).filter(Boolean);
  return {
    likes: tracks(d.likes, 1000),
    recent: tracks(d.recent, 50),
    playlists: arr(d.playlists, 200).filter((p) => p && p.id != null).map((p) => ({
      id: String(p.id).slice(0, 64), name: String(p.name || '').slice(0, 120),
      cover: String(p.cover || '').slice(0, 500), tracks: tracks(p.tracks, 500),
    })),
  };
}

export async function onRequest({ request, env, params }) {
  if (!env.DB) return json({ error: 'Не подключена база данных' }, 500);
  try {
    const db = env.DB;
    await initDb(db);
    const a = params.action;
    const sp = new URL(request.url).searchParams;
    const post = request.method === 'POST';
    const sec = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
    const body = post ? await request.json().catch(() => ({})) : {};

    const admins = String(env.ADMIN_TG || 'bibnaq').split(',').map((x) => x.trim().replace(/^@/, '').toLowerCase()).filter(Boolean);
    const isAdminU = (u) => !!u && (admins.includes(String(u.tg_id)) || (!!u.username && admins.includes(u.username.toLowerCase())));
    const pub = (u) => u && {
      name: u.first_name || u.username || 'Слушатель', username: u.username || '', photo: u.photo || '',
      listen_sec: u.listen_sec || 0, created: u.created, admin: isAdminU(u),
    };

    const token = (request.headers.get('cookie') || '').match(/(?:^|; )wave_s=([a-f0-9]+)/)?.[1];
    const user = token
      ? await db.prepare('SELECT u.* FROM tg_sessions s JOIN tg_users u ON u.id = s.user_id WHERE s.token = ?').bind(await sha(token)).first()
      : null;
    const isAdmin = isAdminU(user);

    // Создаём/обновляем пользователя по данным Telegram и открываем сессию
    const loginTg = async (t) => {
      const tgId = Number(t && t.id);
      if (!tgId) return json({ error: 'Некорректные данные Telegram' }, 400);
      const photo = /^https:\/\/[^\s"'()<>\\]{1,480}$/.test(t.photo_url || '') ? t.photo_url : '';
      await db.prepare('INSERT INTO tg_users(tg_id, username, first_name, photo, created) VALUES(?,?,?,?,?) ON CONFLICT(tg_id) DO UPDATE SET username = excluded.username, first_name = excluded.first_name, photo = excluded.photo')
        .bind(tgId, String(t.username || '').slice(0, 64), String(t.first_name || '').slice(0, 64), photo, now()).run();
      const u = await db.prepare('SELECT * FROM tg_users WHERE tg_id = ?').bind(tgId).first();
      const tk = rnd(32);
      await db.prepare('INSERT INTO tg_sessions(token, user_id, created) VALUES(?,?,?)').bind(await sha(tk), u.id, now()).run();
      return json({ user: pub(u) }, 200, { 'set-cookie': `wave_s=${tk}; Path=/; HttpOnly${sec}; SameSite=Lax; Max-Age=31536000` });
    };

    if (a === 'config') return json({ bot: env.TG_BOT_USERNAME || '' });

    if (a === 'tg' || a === 'tglogin') {
      if (!post) return json({ error: 'Не найдено' }, 404);
      if (!env.TG_BOT_TOKEN) return json({ error: 'Не задан TG_BOT_TOKEN на сервере' }, 500);
      const t = a === 'tg' ? await checkWebApp(body.initData, env.TG_BOT_TOKEN) : await checkWidget(body, env.TG_BOT_TOKEN);
      if (!t) return json({ error: 'Не удалось подтвердить вход через Telegram' }, 401);
      return loginTg(t);
    }

    if (a === 'me') return json({ user: pub(user) });

    if (a === 'sync' && !post) {
      if (!user) return json({ error: 'Нужен вход' }, 401);
      const r = await db.prepare('SELECT data, updated FROM user_data WHERE user_id = ?').bind(user.id).first();
      return json({ data: r ? JSON.parse(r.data) : null, updated: r ? Number(r.updated) : 0 });
    }

    if (a === 'stats') {
      if (!isAdmin) return json({ error: 'Только для администратора' }, 403);
      return json(await collectStats(db));
    }

    if (a === 'featured') {
      const id = sp.get('id');
      if (id) {
        const r = await db.prepare('SELECT * FROM fp WHERE id = ?').bind(id).first();
        if (!r) return json({ error: 'Плейлист не найден' }, 404);
        return json({ playlist: { ...r, tracks: JSON.parse(r.tracks || '[]') } });
      }
      const { results } = await db.prepare('SELECT * FROM fp ORDER BY id DESC').all();
      return json({
        playlists: results.map((r) => {
          const t = JSON.parse(r.tracks || '[]');
          return { id: r.id, name: r.name, category: r.category, cover: r.cover || t[0]?.cover || '', count: t.length };
        }),
      });
    }

    if (!post) return json({ error: 'Не найдено' }, 404);

    if (a === 'sync') {
      if (!user) return json({ error: 'Нужен вход' }, 401);
      if (!body || !body.data || typeof body.data !== 'object') return json({ error: 'Нет данных' }, 400);
      const upd = Math.min(Math.floor(Number(body.updated)) || 0, now() * 1000 + 60000);
      const data = JSON.stringify(cleanSync(body.data));
      if (data.length > 900000) return json({ error: 'Слишком много данных' }, 413);
      const cur = await db.prepare('SELECT data, updated FROM user_data WHERE user_id = ?').bind(user.id).first();
      // Более старая версия не должна затирать новую (например, с давно открытой вкладки)
      if (cur && Number(cur.updated) > upd) return json({ ok: false, updated: Number(cur.updated), data: JSON.parse(cur.data) });
      await db.prepare('INSERT INTO user_data(user_id, data, updated) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated = excluded.updated')
        .bind(user.id, data, upd).run();
      return json({ ok: true, updated: upd });
    }

    if (a === 'logout') {
      if (token) await db.prepare('DELETE FROM tg_sessions WHERE token = ?').bind(await sha(token)).run();
      return json({ ok: true }, 200, { 'set-cookie': `wave_s=; Path=/; HttpOnly${sec}; SameSite=Lax; Max-Age=0` });
    }

    if (a === 'listen') {
      if (!user) return json({ error: 'Нужен вход' }, 401);
      const sec = Math.min(120, Math.max(0, Math.floor(Number(body.sec)) || 0));
      await db.prepare('UPDATE tg_users SET listen_sec = listen_sec + ? WHERE id = ?').bind(sec, user.id).run();
      return json({ ok: true });
    }

    if (a === 'fp_save' || a === 'fp_delete') {
      if (!isAdmin) return json({ error: 'Только для администратора' }, 403);
      if (a === 'fp_delete') {
        await db.prepare('DELETE FROM fp WHERE id = ?').bind(body.id).run();
        return json({ ok: true });
      }
      const name = String(body.name || '').trim().slice(0, 60);
      if (!name) return json({ error: 'Нужно название' }, 400);
      const category = String(body.category || 'Подборка').trim().slice(0, 30) || 'Подборка';
      const cover = /^https:\/\//.test(body.cover || '') ? String(body.cover).slice(0, 500) : '';
      const tracks = (Array.isArray(body.tracks) ? body.tracks : []).slice(0, 200).map((t) => ({
        id: String(t.id), title: String(t.title || '').slice(0, 200), duration: Number(t.duration) || 0,
        cover: String(t.cover || '').slice(0, 500),
        artists: (t.artists || []).slice(0, 10).map((x) => ({ id: x.id, name: String(x.name || '').slice(0, 100) })),
      }));
      if (body.id) {
        await db.prepare('UPDATE fp SET name=?, category=?, cover=?, tracks=? WHERE id=?').bind(name, category, cover, JSON.stringify(tracks), body.id).run();
        return json({ ok: true, id: body.id });
      }
      const r = await db.prepare('INSERT INTO fp(name, category, cover, tracks, created) VALUES(?,?,?,?,?)').bind(name, category, cover, JSON.stringify(tracks), now()).run();
      return json({ ok: true, id: r.meta.last_row_id });
    }

    return json({ error: 'Не найдено' }, 404);
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
}
