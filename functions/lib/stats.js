// Статистика для администратора: используется и админ-панелью (/api/u/stats), и командой /stats в боте.
import { initDb } from './db.js';

const DAY = 86400;

export async function collectStats(db) {
  await initDb(db);
  const now = Math.floor(Date.now() / 1000);

  const total = await db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(listen_sec), 0) AS sec FROM tg_users').first();
  const reg = await db
    .prepare(
      'SELECT COALESCE(SUM(CASE WHEN created >= ? THEN 1 ELSE 0 END), 0) AS d1, ' +
        'COALESCE(SUM(CASE WHEN created >= ? THEN 1 ELSE 0 END), 0) AS w, ' +
        'COALESCE(SUM(CASE WHEN created >= ? THEN 1 ELSE 0 END), 0) AS m FROM tg_users'
    )
    .bind(now - DAY, now - 7 * DAY, now - 30 * DAY)
    .first();
  const { results: byDay } = await db
    .prepare("SELECT strftime('%Y-%m-%d', created, 'unixepoch') AS day, COUNT(*) AS n FROM tg_users WHERE created >= ? GROUP BY day")
    .bind(now - 29 * DAY)
    .all();
  const active = await db.prepare('SELECT COUNT(DISTINCT user_id) AS n FROM tg_sessions WHERE created >= ?').bind(now - 7 * DAY).first();
  const synced = await db.prepare('SELECT COUNT(*) AS n FROM user_data').first();
  const featured = await db.prepare('SELECT COUNT(*) AS n FROM fp').first();
  const { results: top } = await db
    .prepare('SELECT first_name, username, listen_sec FROM tg_users WHERE listen_sec > 0 ORDER BY listen_sec DESC LIMIT 5')
    .all();

  // Полный ряд из 30 дней (включая дни без регистраций), по UTC
  const counts = new Map(byDay.map((r) => [r.day, Number(r.n)]));
  const daily = [];
  for (let i = 29; i >= 0; i--) {
    const day = new Date((now - i * DAY) * 1000).toISOString().slice(0, 10);
    daily.push({ day, n: counts.get(day) || 0 });
  }

  return {
    total: Number(total.n),
    listen_sec: Number(total.sec),
    d1: Number(reg.d1),
    w: Number(reg.w),
    m: Number(reg.m),
    active: Number(active.n),
    synced: Number(synced.n),
    featured: Number(featured.n),
    daily,
    top: top.map((u) => ({ name: u.first_name || u.username || 'Слушатель', username: u.username || '', sec: Number(u.listen_sec) })),
  };
}
