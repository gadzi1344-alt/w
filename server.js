// Wave на VPS: обычный Node.js-сервер + SQLite.
// Раздаёт public/ и вызывает те же обработчики functions/api/*, что и на Cloudflare.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';
import { startBot } from './bot.js';
import { collectStats } from './functions/lib/stats.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(root, 'public');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const DB_PATH = path.resolve(root, process.env.DB_PATH || './data/wave.db');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const sqlite = new Database(DB_PATH);
sqlite.pragma('journal_mode = WAL');

// Небольшая прослойка с тем же интерфейсом, что у Cloudflare D1
function d1(db) {
  const mk = (stmt, args) => ({
    bind: (...a) => mk(stmt, a),
    first: async () => stmt.get(...args) ?? null,
    all: async () => ({ results: stmt.all(...args) }),
    run: async () => runSync(stmt, args),
    _run: () => runSync(stmt, args),
  });
  const runSync = (stmt, args) => {
    const r = stmt.run(...args);
    return { meta: { last_row_id: Number(r.lastInsertRowid), changes: r.changes } };
  };
  return {
    prepare: (sql) => mk(db.prepare(sql), []),
    batch: async (list) => db.transaction(() => list.map((s) => s._run()))(),
  };
}
const env = {
  DB: d1(sqlite),
  YAM_TOKEN: process.env.YAM_TOKEN,
  TG_BOT_TOKEN: process.env.TG_BOT_TOKEN,
  TG_BOT_USERNAME: process.env.TG_BOT_USERNAME,
  ADMIN_TG: process.env.ADMIN_TG,
};

const load = (f) => import(pathToFileURL(path.join(root, 'functions/api', f)).href);
const apiMain = await load('[action].js');
const apiUser = await load('u/[action].js');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

// Ограничение запросов входа: 30 за 10 минут с одного IP
const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 600000);
  list.push(now);
  hits.set(ip, list);
  return list.length > 30;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (!v.some((t) => now - t < 600000)) hits.delete(k); }, 600000).unref();

const send = (res, status, body, headers = {}) => { res.writeHead(status, headers); res.end(body); };
const sendJson = (res, status, data) => send(res, status, JSON.stringify(data), { 'content-type': 'application/json; charset=utf-8' });

async function readBody(req, limit = 2e6) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new Error('too big');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

async function handleApi(req, res, url) {
  const um = url.pathname.match(/^\/api\/u\/([^/]+)$/);
  const mm = url.pathname.match(/^\/api\/([^/]+)$/);
  const mod = um ? apiUser : mm ? apiMain : null;
  if (!mod) return sendJson(res, 404, { error: 'Не найдено' });
  const handler = mod['onRequest' + req.method[0] + req.method.slice(1).toLowerCase()] || mod.onRequest;
  if (!handler) return sendJson(res, 405, { error: 'Метод не поддерживается' });

  const ip = String(req.headers['x-real-ip'] || req.socket.remoteAddress);
  if (um && req.method === 'POST' && ['tg', 'tglogin'].includes(um[1]) && limited(ip))
    return sendJson(res, 429, { error: 'Слишком много попыток входа. Подождите несколько минут.' });

  let body;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    try { body = await readBody(req); } catch (_) { return sendJson(res, 413, { error: 'Слишком большой запрос' }); }
  }
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  const request = new Request(url, { method: req.method, headers, body });

  const r = await handler({ request, env, params: { action: (um || mm)[1] } });
  const out = {};
  r.headers.forEach((v, k) => { if (k !== 'set-cookie') out[k] = v; });
  const cookies = r.headers.getSetCookie();
  if (cookies.length) out['set-cookie'] = cookies;
  send(res, r.status, Buffer.from(await r.arrayBuffer()), out);
}

function serveStatic(req, res, url) {
  let p;
  try { p = decodeURIComponent(url.pathname); } catch (_) { return send(res, 400, 'Bad request'); }
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(PUBLIC, p);
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'Not found', { 'content-type': 'text/plain; charset=utf-8' });
    const ext = path.extname(file);
    send(res, 200, data, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': ext === '.html' || file.endsWith('sw.js') ? 'no-cache' : 'public, max-age=86400',
    });
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0];
    const url = new URL(req.url, `${proto}://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
    serveStatic(req, res, url);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJson(res, 500, { error: 'Внутренняя ошибка сервера' });
  }
});

server.listen(PORT, HOST, () => console.log(`Wave: http://${HOST}:${PORT}  (БД: ${DB_PATH})`));
const admins = String(process.env.ADMIN_TG || 'bibnaq').split(',').map((x) => x.trim().replace(/^@/, '').toLowerCase()).filter(Boolean);
const isAdmin = (from) => !!from && (admins.includes(String(from.id)) || (!!from.username && admins.includes(from.username.toLowerCase())));
if (process.env.TG_BOT_TOKEN && process.env.PUBLIC_URL)
  startBot({ token: process.env.TG_BOT_TOKEN, url: process.env.PUBLIC_URL, getStats: () => collectStats(env.DB), isAdmin });
else console.log('Telegram-бот выключен: задайте TG_BOT_TOKEN и PUBLIC_URL в .env');
const stop = () => { server.close(); sqlite.close(); process.exit(0); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
