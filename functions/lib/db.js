// Общая схема базы: одинаково работает и с Cloudflare D1, и с SQLite на VPS (server.js).
let ready;
export const initDb = (db) =>
  ready ||
  (ready = db
    .batch([
      db.prepare('CREATE TABLE IF NOT EXISTS tg_users(id INTEGER PRIMARY KEY AUTOINCREMENT, tg_id INTEGER UNIQUE NOT NULL, username TEXT, first_name TEXT, photo TEXT, listen_sec INTEGER DEFAULT 0, created INTEGER)'),
      db.prepare('CREATE TABLE IF NOT EXISTS tg_sessions(token TEXT PRIMARY KEY, user_id INTEGER, created INTEGER)'),
      db.prepare("CREATE TABLE IF NOT EXISTS fp(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, category TEXT, cover TEXT, tracks TEXT DEFAULT '[]', created INTEGER)"),
      // Личные данные слушателя (избранное, плейлисты, недавнее), общие для браузера и Telegram Mini App
      db.prepare('CREATE TABLE IF NOT EXISTS user_data(user_id INTEGER PRIMARY KEY, data TEXT NOT NULL, updated INTEGER NOT NULL)'),
    ])
    // Индексы отдельно: SQLite проверяет таблицу уже при подготовке запроса
    .then(() => db.batch([
      db.prepare('CREATE INDEX IF NOT EXISTS idx_tg_users_created ON tg_users(created)'),
      db.prepare('CREATE INDEX IF NOT EXISTS idx_tg_sessions_created ON tg_sessions(created)'),
    ]))
    .catch((e) => { ready = null; throw e; }));
