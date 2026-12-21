'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const D = require('./public/domain.js');

const dataDir = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
fs.mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, 'brewslot.sqlite'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
db.exec('CREATE TABLE IF NOT EXISTS app_state (id INTEGER PRIMARY KEY CHECK(id=1), json TEXT NOT NULL);' +
  'CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL);' +
  'CREATE TABLE IF NOT EXISTS api_keys (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, suffix TEXT NOT NULL, created INTEGER NOT NULL);');
db.prepare('INSERT OR IGNORE INTO app_state (id,json) VALUES (1,?)').run(JSON.stringify(D.empty()));
const read = () => JSON.parse(db.prepare('SELECT json FROM app_state WHERE id=1').get().json);
function mutate(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const state = read(), result = fn(state);
    db.prepare('UPDATE app_state SET json=? WHERE id=1').run(JSON.stringify(state));
    db.exec('COMMIT'); return result;
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
const digest = t => crypto.createHash('sha256').update(String(t)).digest('hex');
function passwordHash(p) {
  if (typeof p !== 'string' || p.length < 10 || p.length > 128) D.fail('비밀번호는 10~128자로 입력해 주세요.');
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(p, salt, 64).toString('hex');
}
function passwordMatches(p, stored) {
  if (typeof p !== 'string' || p.length > 128 || !stored) return false;
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const a = crypto.scryptSync(p, salt, 64), b = Buffer.from(hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function session(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(digest(token), userId, Date.now() + 12 * 3600000);
  return token;
}
function bearer(req) { return /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.authorization || '')?.[1] || ''; }
function authenticate(req, integration = false) {
  const token = bearer(req);
  if (!token) D.fail('로그인이 필요합니다.', 401);
  const row = integration
    ? db.prepare('SELECT user_id FROM api_keys WHERE hash=?').get(digest(token))
    : db.prepare('SELECT user_id FROM sessions WHERE hash=? AND expires>?').get(digest(token), Date.now());
  if (!row) D.fail('인증이 만료됐습니다. 다시 로그인해 주세요.', 401);
  const u = read().users.find(x => x.id === row.user_id);
  if (!u || (integration && u.role !== 'supplier')) D.fail('권한이 없습니다.', 403);
  return u;
}
const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean);
const rate = new Map();
function limit(req) {
  const ip = req.socket.remoteAddress || 'local', now = Date.now();
  const r = rate.get(ip) || { count: 0, until: now + 60000 };
  if (r.until < now) { r.count = 0; r.until = now + 60000; }
  r.count++; rate.set(ip, r);
  if (rate.size > 2000) for (const [k, v] of rate) if (v.until < now) rate.delete(k);
  if (r.count > 20) D.fail('요청이 많습니다. 잠시 후 다시 시도해 주세요.', 429);
}
function json(res, status, value) {
  const data = JSON.stringify(value);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(data);
}
async function body(req) {
  let size = 0, chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 256000) D.fail('요청 파일이 너무 큽니다.', 413);
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) D.fail('JSON 형식을 확인해 주세요.');
    return value;
  } catch (e) { if (e.status) throw e; D.fail('JSON 형식을 확인해 주세요.'); }
}
const mime = { '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json; charset=utf-8' };
const root = path.join(__dirname, 'public');
function staticFile(req, res, pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { D.fail('잘못된 경로입니다.', 400); }
  const file = path.resolve(root, '.' + (decoded === '/' ? '/index.html' : decoded));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) D.fail('페이지를 찾을 수 없습니다.', 404);
  res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff', 'Cache-Control': path.extname(file) === '.html' ? 'no-cache' : 'public, max-age=3600' });
  if (req.method === 'HEAD') res.end(); else fs.createReadStream(file).pipe(res);
}
const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
  try {
    const url = new URL(req.url, 'http://localhost'), p = url.pathname, origin = req.headers.origin;
    if (p.startsWith('/api/')) {
      if (origin) {
        let same = false;
        try { same = new URL(origin).host === req.headers.host; } catch {}
        if (!same && !allowed.includes(origin)) D.fail('허용되지 않은 사이트입니다.', 403);
        res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      }
      if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
      if (req.method === 'POST' && ['/api/auth/register', '/api/auth/login'].includes(p)) {
        limit(req); const b = await body(req);
        if (p.endsWith('/register')) {
          const hash = passwordHash(b.password);
          const user = mutate(s => D.register(s, b, hash));
          return json(res, 201, { user, token: session(user.id) });
        }
        const u = read().users.find(x => x.email === D.clean(b.email, 254).toLowerCase());
        if (!u || !passwordMatches(b.password, u.passwordHash)) D.fail('이메일 또는 비밀번호를 확인해 주세요.', 401);
        return json(res, 200, { user: D.publicUser(u), token: session(u.id) });
      }
      const integration = p.startsWith('/api/integration/');
      const u = authenticate(req, integration);
      if (p === '/api/auth/logout' && req.method === 'POST') {
        db.prepare('DELETE FROM sessions WHERE hash=?').run(digest(bearer(req))); return json(res, 200, { ok: true });
      }
      if (p === '/api/keys' && req.method === 'GET') {
        if (u.role !== 'supplier') D.fail('납품업체 전용 기능입니다.', 403);
        return json(res, 200, { keys: db.prepare('SELECT suffix,created FROM api_keys WHERE user_id=?').all(u.id) });
      }
      if (p === '/api/keys' && req.method === 'POST') {
        if (u.role !== 'supplier') D.fail('납품업체 전용 기능입니다.', 403);
        const token = crypto.randomBytes(32).toString('base64url');
        db.prepare('INSERT INTO api_keys VALUES (?,?,?,?)').run(digest(token), u.id, token.slice(-6), Date.now());
        return json(res, 201, { token });
      }
      if (p === '/api/keys/revoke' && req.method === 'POST') {
        if (u.role !== 'supplier') D.fail('납품업체 전용 기능입니다.', 403);
        const b = await body(req);
        db.prepare('DELETE FROM api_keys WHERE user_id=? AND suffix=?').run(u.id, D.clean(b.suffix, 6));
        return json(res, 200, { ok: true });
      }
      if (integration) {
        if (p === '/api/integration/deliveries' && req.method === 'GET') return json(res, 200, D.view(read(), u).deliveries);
        if (p === '/api/integration/deliveries' && req.method === 'POST') {
          const b = await body(req);
          if (!D.clean(b.externalId, 100)) D.fail('외부 식별자가 필요합니다.');
          const result = mutate(s => {
            const old = s.deliveries.find(d => d.supplierId === u.orgId && d.storeId === b.storeId && d.externalId === b.externalId);
            if (old) return { id: old.id, existing: true };
            return D.execute(s, u.id, 'POST', '/api/deliveries', b);
          });
          return json(res, 200, result);
        }
        D.fail('연동 경로를 찾을 수 없습니다.', 404);
      }
      const b = req.method === 'POST' ? await body(req) : {};
      if (p === '/api/import' && req.method === 'POST') {
        if (u.role === 'supplier') D.fail('매장 계정에서 가져와 주세요.', 403);
        if (!Array.isArray(b.rows) || !b.rows.length || b.rows.length > 40) D.fail('1~40행을 가져올 수 있습니다.');
        const result = mutate(s => b.rows.map((r, i) => {
          try { return D.execute(s, u.id, 'POST', '/api/deliveries', r); }
          catch (e) { e.message = (i + 2) + '행 ' + e.message; throw e; }
        }));
        return json(res, 200, { count: result.length });
      }
      const result = req.method === 'GET' ? D.execute(read(), u.id, req.method, p, b)
        : mutate(s => D.execute(s, u.id, req.method, p, b));
      return json(res, 200, result);
    }
    if (!['GET', 'HEAD'].includes(req.method)) D.fail('허용되지 않은 요청입니다.', 405);
    staticFile(req, res, p);
  } catch (e) {
    if (!e.status) console.error(e);
    if (!res.headersSent) json(res, e.status || 500, { error: e.status ? e.message : '서버에서 요청을 처리하지 못했습니다.' });
    else res.end();
  }
});
const port = Number(process.env.PORT || 4173);
if (require.main === module) server.listen(port, process.env.HOST || '127.0.0.1', () => console.log('Brewslot listening on port ' + port));
module.exports = { server, db, read, mutate };
