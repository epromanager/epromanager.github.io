// ════════════════════════════════════════════════════════════════
// Serveur LOCAL de test : fichiers statiques + émulation minimale de Supabase (Auth, REST,
// Storage, fonctions serveur) au-dessus de la vraie base (mêmes migrations, même RLS).
//
//   node dev/server.mjs [port]            → base embarquée (PGlite), données dans .local-data/
//   DB=etm node dev/server.mjs [port]     → Postgres local (socket /tmp:54322), pour les tests
//
// Pour essayer l'application sur sa machine uniquement : PAS pour la production
// (en production, l'application parle directement au projet Supabase).
// Les rangs « synchronisés » et Discord y sont SIMULÉS (aucun appel aux API externes).
// ════════════════════════════════════════════════════════════════
import http from 'node:http';
import { readFile, stat, readdir, mkdir } from 'node:fs/promises';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, extname, normalize, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const ROOT = process.argv[2] && !/^\d+$/.test(process.argv[2]) ? resolve(process.argv[2]) : resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv.find((a, i) => i >= 2 && /^\d+$/.test(a)) || 8787);
const DATA = join(ROOT, '.local-data');
// Secret de signature des sessions locales (gardé d'un lancement à l'autre)
mkdirSync(DATA, { recursive: true });
const SECRET_FILE = join(DATA, 'jwt-secret');
if (!existsSync(SECRET_FILE)) writeFileSync(SECRET_FILE, crypto.randomBytes(32).toString('hex'));
const SECRET = process.env.DEV_JWT_SECRET || readFileSync(SECRET_FILE, 'utf8').trim();
let pool;
if (process.env.DB) {
  const pg = (await import('pg')).default;
  pool = new pg.Pool({ host: '/tmp', port: 54322, user: 'postgres', database: process.env.DB, max: 8 });
} else {
  // Base embarquée : une seule connexion, les requêtes passent l'une après l'autre.
  const { PGlite } = await import('@electric-sql/pglite');
  await mkdir(DATA, { recursive: true });
  const db = await PGlite.create(join(DATA, 'db'));
  const wrap = r => ({ rows: r.rows, rowCount: r.affectedRows || r.rows.length });
  const q = (text, params) => db.query(text, params).then(wrap);
  let chain = Promise.resolve();
  const lock = fn => { const p = chain.then(fn); chain = p.catch(() => {}); return p; };
  pool = {
    query: (t, p) => lock(() => q(t, p)),
    connect: () => new Promise(ok => { chain = chain.then(() => new Promise(release => ok({ query: q, release }))); }),
  };
  const { rows: [has] } = await pool.query("select to_regclass('public.games') is not null as ok");
  if (!has.ok) {
    console.log('Première exécution : création de la base…');
    const files = [join(ROOT, 'supabase/tests/00_local_stub.sql'), ...(await readdir(join(ROOT, 'supabase/migrations'))).sort().map(f => join(ROOT, 'supabase/migrations', f))];
    for (const f of files) await lock(() => db.exec(readFileSync(f, 'utf8')));
    console.log('Base prête.');
  }
}

const ANON = jwt({ role: 'anon', iss: 'dev' }, 10 * 365 * 86400);

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain' };

function b64u(b) { return Buffer.from(b).toString('base64url'); }
function jwt(payload, ttl = 3600) {
  const now = Math.floor(Date.now() / 1000);
  const body = b64u(JSON.stringify({ ...payload, iat: now, exp: now + ttl }));
  const head = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const sig = crypto.createHmac('sha256', SECRET).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}
function verify(tok) {
  const [h, b, s] = String(tok || '').split('.');
  if (!s) return null;
  const ok = crypto.createHmac('sha256', SECRET).update(`${h}.${b}`).digest('base64url');
  if (ok !== s) return null;
  const p = JSON.parse(Buffer.from(b, 'base64url').toString());
  return p.exp > Date.now() / 1000 ? p : null;
}
const refreshTokens = new Map();
function hashPw(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${crypto.scryptSync(pw, salt, 32).toString('hex')}`;
}
const checkPw = (pw, h) => { const [salt] = String(h).split(':'); return hashPw(pw, salt) === h; };

async function session(u, aal = 'aal1') {
  const now = Math.floor(Date.now() / 1000);
  const amr = [{ method: 'password', timestamp: now }, ...(aal === 'aal2' ? [{ method: 'totp', timestamp: now }] : [])];
  const access = jwt({ sub: u.id, role: 'authenticated', aud: 'authenticated', email: u.email, aal, amr, session_id: crypto.randomUUID() });
  const refresh = crypto.randomBytes(24).toString('hex');
  refreshTokens.set(refresh, { id: u.id, aal });
  return { access_token: access, token_type: 'bearer', expires_in: 3600, expires_at: now + 3600,
    refresh_token: refresh, user: await userObj(u) };
}
async function userObj(u) {
  const { rows } = await pool.query("select id, friendly_name, factor_type, status, created_at, updated_at from auth.mfa_factors where user_id = $1", [u.id]);
  return { id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, email_confirmed_at: u.created_at,
    user_metadata: u.raw_user_meta_data || {}, app_metadata: { provider: 'email' }, created_at: u.created_at, updated_at: u.created_at, factors: rows };
}
// TOTP (RFC 6238)
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32dec = s => { let bits = ''; for (const c of s.replace(/=+$/, '')) bits += B32.indexOf(c).toString(2).padStart(5, '0'); return Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2))); };
export function totp(secret, t = Date.now(), step = 0) {
  const ctr = Buffer.alloc(8); ctr.writeBigUInt64BE(BigInt(Math.floor(t / 30000) + step));
  const h = crypto.createHmac('sha1', b32dec(secret)).update(ctr).digest();
  const o = h[19] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}

function send(res, status, body, headers = {}) {
  const data = body === undefined ? '' : (typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(data);
}
async function readBody(req) {
  const chunks = []; for await (const c of req) chunks.push(c);
  const s = Buffer.concat(chunks).toString();
  return s ? JSON.parse(s) : {};
}

// ── Auth ─────────────────────────────────────────────────────────
async function auth(req, res, path, url) {
  const body = req.method === 'GET' ? {} : await readBody(req);
  if (path === '/signup') {
    const { email, password, data } = body;
    const ex = await pool.query('select 1 from auth.users where email = lower($1)', [email]);
    if (ex.rowCount) return send(res, 422, { code: 422, error_code: 'user_already_exists', msg: 'User already registered', message: 'User already registered' });
    const { rows: [u] } = await pool.query('insert into auth.users (email, encrypted_password, raw_user_meta_data) values (lower($1), $2, $3) returning *',
      [email, hashPw(password), data || {}]);
    return send(res, 200, await session(u));
  }
  if (path === '/token') {
    const grant = url.searchParams.get('grant_type');
    if (grant === 'password') {
      const { rows: [u] } = await pool.query('select * from auth.users where email = lower($1)', [body.email]);
      if (!u || !checkPw(body.password, u.encrypted_password)) return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials', message: 'Invalid login credentials', code: 'invalid_credentials' });
      return send(res, 200, await session(u));
    }
    if (grant === 'refresh_token') {
      const rt = refreshTokens.get(body.refresh_token);
      if (!rt) return send(res, 400, { error: 'invalid_grant', message: 'Invalid Refresh Token' });
      const { rows: [u] } = await pool.query('select * from auth.users where id = $1', [rt.id]);
      return send(res, 200, await session(u, rt.aal));
    }
  }
  const claims = verify((req.headers.authorization || '').replace(/^Bearer /, ''));
  if (path === '/user') {
    if (!claims?.sub) return send(res, 401, { message: 'invalid JWT' });
    if (req.method === 'PUT' && body.password) await pool.query('update auth.users set encrypted_password = $2 where id = $1', [claims.sub, hashPw(body.password)]);
    const { rows: [u] } = await pool.query('select * from auth.users where id = $1', [claims.sub]);
    return send(res, 200, await userObj(u));
  }
  const fm = path.match(/^\/factors(?:\/([0-9a-f-]+))?(?:\/(challenge|verify))?$/);
  if (fm) {
    if (!claims?.sub) return send(res, 401, { message: 'invalid JWT' });
    const [, fid, act] = fm;
    if (!fid && req.method === 'POST') {
      const secret = Array.from(crypto.randomBytes(20)).map(b => B32[b % 32]).join('');
      const { rows: [f] } = await pool.query("insert into auth.mfa_factors (user_id, friendly_name, secret) values ($1, $2, $3) returning *", [claims.sub, body.friendly_name, secret]);
      const qr = `data:image/svg+xml;utf-8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 29 29"><rect width="29" height="29" fill="#fff"/>' + Array.from({ length: 160 }, (_, i) => `<rect x="${(i * 7) % 29}" y="${Math.floor(i * 7 / 29) % 29}" width="1" height="1"/>`).join('') + '<rect x="1" y="1" width="7" height="7" fill="none" stroke="#000"/><rect x="21" y="1" width="7" height="7" fill="none" stroke="#000"/><rect x="1" y="21" width="7" height="7" fill="none" stroke="#000"/></svg>')}`;
      return send(res, 200, { id: f.id, type: 'totp', friendly_name: f.friendly_name, totp: { qr_code: qr, secret, uri: `otpauth://totp/ETM:${claims.email}?secret=${secret}` } });
    }
    if (fid && act === 'challenge') return send(res, 200, { id: crypto.randomUUID(), type: 'totp', expires_at: Math.floor(Date.now() / 1000) + 300 });
    if (fid && act === 'verify') {
      const { rows: [f] } = await pool.query('select * from auth.mfa_factors where id = $1 and user_id = $2', [fid, claims.sub]);
      const ok = f && [-1, 0, 1].some(st => totp(f.secret, Date.now(), st) === String(body.code));
      if (!ok) return send(res, 422, { code: 'mfa_verification_failed', message: 'Invalid TOTP code entered' });
      await pool.query("update auth.mfa_factors set status = 'verified' where id = $1", [fid]);
      const { rows: [u] } = await pool.query('select * from auth.users where id = $1', [claims.sub]);
      return send(res, 200, await session(u, 'aal2'));
    }
    if (fid && req.method === 'DELETE') {
      await pool.query('delete from auth.mfa_factors where id = $1 and user_id = $2', [fid, claims.sub]);
      return send(res, 200, { id: fid });
    }
  }
  if (path === '/logout') return send(res, 204);
  if (path === '/recover') return send(res, 200, {});
  return send(res, 404, { message: 'not found' });
}

// ── PostgREST (sous-ensemble) ─────────────────────────────────────
const IDENT = /^[a-z_][a-z0-9_]*$/;
const colTypes = new Map();
async function typesOf(table) {
  if (!colTypes.has(table)) {
    const { rows } = await pool.query(`select a.attname, t.typname, t.typcategory::text as typcategory from pg_attribute a join pg_type t on t.oid = a.atttypid
      where a.attrelid = ('public.' || $1)::regclass and a.attnum > 0 and not a.attisdropped`, [table]);
    colTypes.set(table, Object.fromEntries(rows.map(r => [r.attname, r])));
  }
  return colTypes.get(table);
}
const conv = (v, ty) => (v === null || v === undefined ? null
  : ty && (ty.typname === 'jsonb' || ty.typname === 'json') ? JSON.stringify(v)
  : Array.isArray(v) && ty?.typcategory === 'A' ? v : typeof v === 'object' ? JSON.stringify(v) : v);

function splitList(s) {   // a,"b,c",d
  const out = []; let cur = ''; let q = false;
  for (const ch of s) { if (ch === '"') { q = !q; continue; } if (ch === ',' && !q) { out.push(cur); cur = ''; } else cur += ch; }
  out.push(cur); return out;
}
function filters(url, params) {
  const where = [];
  for (const [k, raw] of url.searchParams) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue;
    if (!IDENT.test(k)) throw Object.assign(new Error('bad column'), { status: 400 });
    let v = raw, neg = false;
    if (v.startsWith('not.')) { neg = true; v = v.slice(4); }
    const i = v.indexOf('.'); const op = v.slice(0, i); const val = v.slice(i + 1);
    let sql;
    const p = x => { params.push(x); return `$${params.length}`; };
    switch (op) {
      case 'eq': sql = `"${k}" = ${p(val)}`; break;
      case 'neq': sql = `"${k}" <> ${p(val)}`; break;
      case 'gt': sql = `"${k}" > ${p(val)}`; break;
      case 'gte': sql = `"${k}" >= ${p(val)}`; break;
      case 'lt': sql = `"${k}" < ${p(val)}`; break;
      case 'lte': sql = `"${k}" <= ${p(val)}`; break;
      case 'like': sql = `"${k}"::text like ${p(val.replace(/\*/g, '%'))}`; break;
      case 'ilike': sql = `"${k}"::text ilike ${p(val.replace(/\*/g, '%'))}`; break;
      case 'is': sql = `"${k}" is ${val === 'null' ? 'null' : val === 'true' ? 'true' : 'false'}`; break;
      case 'in': sql = `"${k}"::text = any(${p(splitList(val.replace(/^\(|\)$/g, '')))}::text[])`; break;
      default: throw Object.assign(new Error(`op ${op} non géré`), { status: 400 });
    }
    where.push(neg ? `not (${sql})` : sql);
  }
  return where.length ? ` where ${where.join(' and ')}` : '';
}
function orderBy(url) {
  const o = url.searchParams.get('order');
  if (!o) return '';
  return ' order by ' + o.split(',').map(part => {
    const [c, ...mods] = part.split('.');
    if (!IDENT.test(c)) throw new Error('bad order');
    return `"${c}" ${mods.includes('desc') ? 'desc' : 'asc'}${mods.includes('nullsfirst') ? ' nulls first' : mods.includes('nullslast') ? ' nulls last' : ''}`;
  }).join(', ');
}
function selectCols(url) {
  const s = url.searchParams.get('select') || '*';
  if (s === '*') return '*';
  return s.split(',').map(c => { c = c.trim(); if (!IDENT.test(c)) throw Object.assign(new Error(`select "${c}" non géré par l'émulateur`), { status: 400 }); return `"${c}"`; }).join(', ');
}

async function withRole(req, fn) {
  const key = req.headers.authorization?.replace(/^Bearer /, '') || req.headers.apikey;
  const claims = verify(key) || { role: 'anon' };
  const role = claims.role === 'authenticated' ? 'authenticated' : 'anon';
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`set local role ${role}`);
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    const r = await fn(c);
    await c.query('commit');
    return r;
  } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
}

const procs = new Map();
async function procArgs(fn) {
  if (!procs.has(fn)) {
    const { rows } = await pool.query(`select p.proargnames as names, array(select t.typname || '|' || t.typcategory::text from unnest(p.proargtypes) with ordinality a(oid, n) join pg_type t on t.oid = a.oid order by n) as types,
      p.pronargdefaults as ndef, t.typname as ret from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_type t on t.oid = p.prorettype
      where n.nspname = 'public' and p.proname = $1`, [fn]);
    procs.set(fn, rows);
  }
  return procs.get(fn);
}

async function rest(req, res, path, url) {
  const single = /vnd\.pgrst\.object/.test(req.headers.accept || '');
  const prefer = req.headers.prefer || '';
  const m = path.match(/^\/rpc\/([a-z_0-9]+)$/);
  if (m) {
    const fn = m[1]; const body = req.method === 'GET' ? {} : await readBody(req);
    const cands = await procArgs(fn);
    const keys = Object.keys(body);
    const proc = cands.find(p => keys.every(k => (p.names || []).includes(k)));
    if (!proc) return send(res, 404, { code: 'PGRST202', message: `function ${fn} not found` });
    const params = []; const args = keys.map(k => {
      const i = proc.names.indexOf(k); const [typname, cat] = proc.types[i].split('|');
      params.push(conv(body[k], { typname, typcategory: cat }));
      return `"${k}" => $${params.length}::${typname === '_uuid' ? 'uuid[]' : typname === '_text' ? 'text[]' : typname}`;
    });
    const r = await withRole(req, c => c.query(`select public."${fn}"(${args.join(', ')}) as r`, params));
    const val = r.rows[0]?.r;
    return send(res, 200, proc.ret === 'void' ? 'null' : JSON.stringify(val ?? null));
  }
  const table = path.slice(1);
  if (!IDENT.test(table)) return send(res, 404, { message: 'bad table' });
  const params = [];
  let sql;
  if (req.method === 'GET' || req.method === 'HEAD') {
    sql = `select ${selectCols(url)} from public."${table}"${filters(url, params)}${orderBy(url)}`;
    const lim = url.searchParams.get('limit'); const off = url.searchParams.get('offset');
    if (lim) sql += ` limit ${Number(lim)}`; if (off) sql += ` offset ${Number(off)}`;
  } else if (req.method === 'POST') {
    const body = await readBody(req); const rows = Array.isArray(body) ? body : [body];
    const types = await typesOf(table);
    const cols = [...new Set(rows.flatMap(Object.keys))];
    cols.forEach(c => { if (!IDENT.test(c)) throw new Error('bad col'); });
    const values = rows.map(r => `(${cols.map(c => { if (!(c in r)) return 'default'; params.push(conv(r[c], types[c])); return `$${params.length}`; }).join(', ')})`);
    sql = `insert into public."${table}" (${cols.map(c => `"${c}"`).join(', ')}) values ${values.join(', ')}`;
    if (/merge-duplicates/.test(prefer)) {
      const oc = (url.searchParams.get('on_conflict') || '').split(',').filter(Boolean);
      sql += ` on conflict (${oc.map(c => `"${c}"`).join(', ')}) do update set ${cols.filter(c => !oc.includes(c)).map(c => `"${c}" = excluded."${c}"`).join(', ')}`;
    } else if (/ignore-duplicates/.test(prefer)) sql += ' on conflict do nothing';
    sql += ` returning ${selectCols(url)}`;
  } else if (req.method === 'PATCH') {
    const body = await readBody(req); const types = await typesOf(table);
    const sets = Object.keys(body).map(c => { if (!IDENT.test(c)) throw new Error('bad col'); params.push(conv(body[c], types[c])); return `"${c}" = $${params.length}`; });
    sql = `update public."${table}" set ${sets.join(', ')}${filters(url, params)} returning ${selectCols(url)}`;
  } else if (req.method === 'DELETE') {
    sql = `delete from public."${table}"${filters(url, params)} returning ${selectCols(url)}`;
  } else return send(res, 405, {});

  const r = await withRole(req, c => c.query(sql, params));
  if (req.method !== 'GET' && !/return=representation/.test(prefer)) return send(res, req.method === 'POST' ? 201 : 204);
  if (single) {
    if (r.rows.length !== 1) return send(res, 406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${r.rows.length} rows` });
    return send(res, 200, r.rows[0]);
  }
  return send(res, req.method === 'POST' ? 201 : 200, r.rows);
}

// ── Fichiers statiques ───────────────────────────────────────────
// ── Storage (bucket public « logos ») ───────────────────────────
const STORE = process.env.DB ? join(process.env.HOME || '/root', 'etm-storage') : join(DATA, 'storage');
async function storage(req, res, path) {
  const { mkdir, writeFile } = await import('node:fs/promises');
  let m = path.match(/^\/object\/public\/logos\/(.+)$/);
  if (m && req.method === 'GET') {
    const f = join(STORE, normalize(m[1]).replace(/^(\.\.[/\\])+/, ''));
    try { const data = await readFile(f); res.writeHead(200, { 'content-type': 'image/webp', 'cache-control': 'no-store' }); return res.end(data); }
    catch { res.writeHead(404); return res.end('not found'); }
  }
  m = path.match(/^\/object\/logos\/(.+)$/);
  if (m && (req.method === 'POST' || req.method === 'PUT')) {
    const name = decodeURIComponent(m[1]);
    const ok = await withRole(req, c => c.query('select public.can_write_logo($1) as ok', [name]).then(r => r.rows[0]?.ok));
    if (!ok) return send(res, 403, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
    const chunks = []; for await (const c of req) chunks.push(c);
    let buf = Buffer.concat(chunks);
    const ct = req.headers['content-type'] || '';
    const bm = ct.match(/boundary=(?:"([^"]+)"|([^;]+))/);
    if (bm) {   // multipart : on garde la partie fichier
      const b = Buffer.from(`--${bm[1] || bm[2]}`);
      const parts = []; let i = buf.indexOf(b);
      while (i !== -1) { const j = buf.indexOf(b, i + b.length); if (j === -1) break; parts.push(buf.subarray(i + b.length + 2, j - 2)); i = j; }
      const file = parts.find(x => /content-type:\s*image\//i.test(x.subarray(0, 300).toString())) || parts.at(-1);
      buf = file.subarray(file.indexOf('\r\n\r\n') + 4);
    }
    if (buf.length > 1048576) return send(res, 413, { statusCode: '413', error: 'Payload too large', message: 'The object exceeded the maximum allowed size' });
    const f = join(STORE, name);
    await mkdir(join(f, '..'), { recursive: true });
    await writeFile(f, buf);
    return send(res, 200, { Key: `logos/${name}`, Id: name });
  }
  return send(res, 404, { message: 'not found' });
}

// ── Fonctions serveur (émulation locale : DONNÉES SIMULÉES, aucun appel aux API des jeux ni à Discord) ──
const DEMO_RANKS = {
  'league-of-legends': [['diamond', 2, 54], ['emerald', 1, 12], ['master', null, 187], ['diamond', 4, 3], ['platinum', 1, 77]],
  valorant: [['immortal', 2, 41], ['ascendant', 3, 88], ['diamond', 1, 12], ['immortal', 1, 5], ['ascendant', 1, 60]],
  'counter-strike-2': [['level-10', null, 2310], ['level-9', null, 1980], ['level-8', null, 1730]],
  'overwatch-2': [['master', 3, null], ['grandmaster', 5, null], ['diamond', 1, null]],
  'apex-legends': [['master', null, 16200], ['diamond', 2, 12900], ['diamond', 4, 11800]],
};
async function functionsApi(req, res, name) {
  const body = await readBody(req);
  const key = req.headers.authorization?.replace(/^Bearer /, '');
  const claims = verify(key);
  if (!claims?.sub) return send(res, 401, { error: 'unauthorized' });
  if (name === 'account-sync') {
    if (body.ping) return send(res, 200, { ok: true, configured: { riot: true, henrik: true, faceit: true, overfast: true, apexstatus: true }, demo: true });
    const { rows: [g] } = await pool.query('select id, slug, characters from games where id = $1', [body.game_id]);
    if (!g || !DEMO_RANKS[g.slug]) return send(res, 200, { ok: true, configured: false, supported: false, results: [] });
    const results = [];
    for (const uid of (body.user_ids || []).slice(0, 12)) {
      const ok = await withRole(req, c => c.query('select public.can_see_user($1) as ok', [uid]).then(r => r.rows[0]?.ok));
      if (!ok) continue;
      const { rows: [p] } = await pool.query('select game_accounts from profiles where id = $1', [uid]);
      const acc = p?.game_accounts?.[g.slug]; const id = typeof acc === 'string' ? acc : acc?.id;
      if (!id) { results.push({ user_id: uid, status: 'no_account' }); continue; }
      const h = parseInt(uid.replace(/-/g, '').slice(0, 7), 16) % 9973;
      const [tier, division, points] = DEMO_RANKS[g.slug][h % DEMO_RANKS[g.slug].length];
      const chars = g.characters || [];
      const recent = ['league-of-legends', 'valorant', 'counter-strike-2'].includes(g.slug) ? Array.from({ length: 5 }, (_, i) => ({
        id: `demo-${i}`, char: chars.length ? chars[(h + i * 7) % chars.length].name : null, win: ((h >> i) & 1) === 1, k: 3 + ((h + i) % 12), d: 2 + ((h * i) % 7), a: 4 + ((h + 3 * i) % 9),
        map: g.slug === 'league-of-legends' ? null : ['Ascent', 'Bind', 'Haven', 'Lotus', 'Split'][i], ts: Date.now() - (i + 1) * 3.6e6 * (5 + (h % 7)) })) : [];
      const wins = 40 + (h % 60), losses = 30 + (h % 45);
      await pool.query(`insert into account_stats (user_id, game_id, account_id, source, status, rank, level, recent, extra, fetched_at)
        values ($1,$2,$3,$4,'ok',$5,$6,$7,'{"demo":true}',now()) on conflict (user_id, game_id) do update set account_id = excluded.account_id, status = 'ok', rank = excluded.rank, level = excluded.level, recent = excluded.recent, fetched_at = now()`,
        [uid, g.id, id, { 'league-of-legends': 'riot', valorant: 'henrik', 'counter-strike-2': 'faceit', 'overwatch-2': 'overfast', 'apex-legends': 'apexstatus' }[g.slug],
         JSON.stringify(g.slug === 'counter-strike-2' ? { tier, label: `FACEIT ${tier.slice(6)}`, points, division: null } : { tier, division, points, wins: g.slug === 'league-of-legends' ? wins : undefined, losses: g.slug === 'league-of-legends' ? losses : undefined }),
         100 + (h % 400), JSON.stringify(recent)]);
      results.push({ user_id: uid, status: 'ok' });
    }
    return send(res, 200, { ok: true, configured: true, supported: true, results });
  }
  if (name === 'discord-api') {
    if (body.action === 'channels') return send(res, 200, { channels: [{ id: '100000000000000001', name: 'annonces' }, { id: '100000000000000002', name: 'lol-equipe' }, { id: '100000000000000003', name: 'valorant-equipe' }, { id: '100000000000000004', name: 'staff' }] });
    if (body.action === 'test') return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'not_found' });
}

async function serveStatic(req, res, path) {
  if (path === '/js/config.js') {
    const s = (await readFile(join(ROOT, 'js/config.js'), 'utf8'))
      .replace('__SUPABASE_URL__', `http://127.0.0.1:${PORT}`).replace('__SUPABASE_ANON_KEY__', ANON).replace('__DISCORD_CLIENT_ID__', process.env.DISCORD_CLIENT_ID || '000000000000000000');
    res.writeHead(200, { 'content-type': MIME['.js'], 'cache-control': 'no-store' }); return res.end(s);
  }
  let p = normalize(decodeURIComponent(path)).replace(/^(\.\.[/\\])+/, '');
  if (p.endsWith('/')) p += 'index.html';
  let f = join(ROOT, p);
  try { if ((await stat(f)).isDirectory()) f = join(f, 'index.html'); } catch { /* 404 */ }
  try {
    const data = await readFile(f);
    res.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  } catch { res.writeHead(404); res.end('not found'); }
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith('/auth/v1')) return await auth(req, res, url.pathname.slice(8), url);
    if (url.pathname.startsWith('/rest/v1')) return await rest(req, res, url.pathname.slice(8), url);
    if (url.pathname.startsWith('/storage/v1')) return await storage(req, res, url.pathname.slice(11));
    if (url.pathname.startsWith('/functions/v1/')) return await functionsApi(req, res, url.pathname.slice(14));
    return await serveStatic(req, res, url.pathname);
  } catch (e) {
    const status = e.status || (e.code === '42501' ? 403 : 400);
    if (!e.code) console.error(e);
    send(res, status, { code: e.code || 'DEV', message: e.message, details: e.detail || null, hint: e.hint || null });
  }
}).listen(PORT, '127.0.0.1', async () => {
  const url = `http://127.0.0.1:${PORT}/app/`;
  console.log(`E-Team Manager (local) : ${url}\nFermez cette fenêtre pour arrêter le serveur.`);
  if (process.env.ETM_OPEN === '1') {
    const { exec } = await import('node:child_process');
    exec(process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`);
  }
});
