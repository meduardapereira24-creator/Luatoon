// Lua Toon — servidor (Express + Turso/libSQL + JWT + uploads em base64 no banco)
// Leitura sob a luz da lua.
// Banco permanente no Turso (grátis): obras/contas/comentários não somem
// quando a Render reinicia. Imagens ficam guardadas no próprio banco.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const express = require('express');
const { createClient } = require('@libsql/client');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
let compression = null;
try { compression = require('compression'); } catch (e) { compression = null; }
let sharp = null;
try { sharp = require('sharp'); } catch (e) { sharp = null; }

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'lua-toon-dev-secret';
const TURSO_URL = process.env.TURSO_DATABASE_URL || process.env.TURSO_URL || '';
const TURSO_TOKEN = process.env.TURSO_AUTH_TOKEN || process.env.TURSO_TOKEN || '';

if (!TURSO_URL) {
  console.error('[Lua Toon] Faltou TURSO_DATABASE_URL nas variáveis de ambiente da Render.');
}
const client = createClient({ url: TURSO_URL || 'file:lua-toon-local.db', authToken: TURSO_TOKEN || undefined });

async function q(sql, args = []) {
  const rs = await client.execute({ sql, args });
  return rs;
}
async function get(sql, args = []) {
  const rs = await q(sql, args);
  return rs.rows[0] || null;
}
async function all(sql, args = []) {
  const rs = await q(sql, args);
  return rs.rows;
}
async function run(sql, args = []) {
  const rs = await q(sql, args);
  return { lastInsertRowid: rs.lastInsertRowid ? Number(rs.lastInsertRowid) : null, rowsAffected: rs.rowsAffected };
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  bio TEXT DEFAULT '',
  avatar_url TEXT,
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS manhwas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT 'Maria',
  synopsis TEXT DEFAULT '',
  genres TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'Em andamento',
  origin TEXT NOT NULL DEFAULT 'Meu (eu que fiz)',
  cover_url TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS chapters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  manhwa_id INTEGER NOT NULL REFERENCES manhwas(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  title TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (manhwa_id, number)
);
CREATE TABLE IF NOT EXISTS pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  image_url TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS favorites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  manhwa_id INTEGER NOT NULL REFERENCES manhwas(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, manhwa_id)
);
CREATE TABLE IF NOT EXISTS ratings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  manhwa_id INTEGER NOT NULL REFERENCES manhwas(id) ON DELETE CASCADE,
  stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, manhwa_id)
);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  manhwa_id INTEGER REFERENCES manhwas(id) ON DELETE CASCADE,
  chapter_id INTEGER REFERENCES chapters(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS reading_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  manhwa_id INTEGER NOT NULL REFERENCES manhwas(id) ON DELETE CASCADE,
  chapter_id INTEGER REFERENCES chapters(id) ON DELETE CASCADE,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, manhwa_id)
);
CREATE TABLE IF NOT EXISTS images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mime TEXT NOT NULL DEFAULT 'image/jpeg',
  data TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

async function initDb() {
  for (const stmt of SCHEMA.split(';').map(s => s.trim()).filter(Boolean)) {
    await q(stmt);
  }
  try { await q('ALTER TABLE users ADD COLUMN avatar_url TEXT'); } catch (e) {}
  try { await q('ALTER TABLE users ADD COLUMN birth_date TEXT'); } catch (e) {}
  try { await q('ALTER TABLE manhwas ADD COLUMN is_adult INTEGER NOT NULL DEFAULT 0'); } catch (e) {}
  await ensureAdmin();
}

async function ensureAdmin() {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || '';
  if (!email || !password) return;
  const existing = await get('SELECT id FROM users WHERE email = ?', [email]);
  if (existing) {
    await run('UPDATE users SET is_admin = 1 WHERE id = ?', [existing.id]);
    return;
  }
  const hash = bcrypt.hashSync(password, 10);
  await run('INSERT INTO users (name, email, password_hash, is_admin) VALUES (?, ?, ?, 1)', ['Maria (admin)', email, hash]);
  console.log(`[Lua Toon] Conta admin criada: ${email}`);
}

const app = express();
app.disable('x-powered-by');
if (compression) app.use(compression());
app.set('trust proxy', 1);
app.use((_req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'SAMEORIGIN');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});
const rateBuckets = new Map();
function rateLimit(max, windowMs) {
  return (req, res, next) => {
    const key = req.ip + ':' + req.path;
    const now = Date.now();
    const bucket = (rateBuckets.get(key) || []).filter(t => now - t < windowMs);
    if (bucket.length >= max) return res.status(429).json({ error: 'Muitas tentativas. Espera um pouquinho e tenta de novo.' });
    bucket.push(now); rateBuckets.set(key, bucket); next();
  };
}
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

function publicUser(u) {
  if (!u) return null;
  return { id: u.id, name: u.name, email: u.email, bio: u.bio || '', avatar_url: u.avatar_url || null, is_admin: !!u.is_admin, is_adult: isAdultUser(u), created_at: u.created_at };
}
function isAdultUser(u) {
  if (!u) return false;
  if (u.is_admin) return true;
  if (!u.birth_date) return false;
  const b = new Date(u.birth_date + 'T00:00:00');
  if (isNaN(b)) return false;
  const now = new Date();
  let age = now.getFullYear() - b.getFullYear();
  const m = now.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < b.getDate())) age--;
  return age >= 18;
}
function signToken(user) {
  return jwt.sign({ id: user.id, email: user.email, is_admin: !!user.is_admin }, JWT_SECRET, { expiresIn: '30d' });
}
async function optionalAuth(req, _res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  req.user = null;
  if (token) {
    try {
      const payload = jwt.verify(token, JWT_SECRET);
      req.user = await get('SELECT * FROM users WHERE id = ?', [payload.id]) || null;
    } catch { req.user = null; }
  }
  next();
}
function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Você precisa entrar na sua conta.' });
  next();
}
function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Você precisa entrar na sua conta.' });
  if (!req.user.is_admin) return res.status(403).json({ error: 'Só a administradora pode postar manhwas e capítulos.' });
  next();
}
function parseGenres(input) {
  if (Array.isArray(input)) return input.map(String).map(s => s.trim()).filter(Boolean);
  if (typeof input === 'string') {
    try { const j = JSON.parse(input); if (Array.isArray(j)) return j.map(String).map(s => s.trim()).filter(Boolean); } catch {}
    return input.split(',').map(s => s.trim()).filter(Boolean);
  }
  return [];
}
async function manhwaRow(row, userId) {
  if (!row) return null;
  const out = { ...row, genres: JSON.parse(row.genres || '[]') };
  out.avg_rating = row.avg_rating ? Number(Number(row.avg_rating).toFixed(1)) : null;
  out.rating_count = Number(row.rating_count || 0);
  out.favorite_count = Number(row.favorite_count || 0);
  out.chapter_count = Number(row.chapter_count || 0);
  if (userId) {
    out.is_favorite = !!(await get('SELECT 1 AS x FROM favorites WHERE user_id = ? AND manhwa_id = ?', [userId, row.id]));
    const r = await get('SELECT stars FROM ratings WHERE user_id = ? AND manhwa_id = ?', [userId, row.id]);
    out.user_rating = r ? r.stars : null;
  }
  return out;
}
async function manhwaRows(rows, userId) {
  const out = [];
  for (const r of rows) out.push(await manhwaRow(r, userId));
  return out;
}
const MANHWA_SELECT = `
  SELECT m.*,
    (SELECT ROUND(AVG(stars), 1) FROM ratings WHERE manhwa_id = m.id) AS avg_rating,
    (SELECT COUNT(*) FROM ratings WHERE manhwa_id = m.id) AS rating_count,
    (SELECT COUNT(*) FROM favorites WHERE manhwa_id = m.id) AS favorite_count,
    (SELECT COUNT(*) FROM chapters WHERE manhwa_id = m.id) AS chapter_count
  FROM manhwas m`;

// ---- Uploads: imagem vai pro banco (base64) e é servida em /img/:id ----
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^image\//.test(file.mimetype)) cb(null, true);
    else cb(new Error('Envie apenas imagens (JPG, PNG ou WebP).'));
  },
});
async function saveImage(file) {
  if (!file) return null;
  const info = await run('INSERT INTO images (mime, data) VALUES (?, ?)', [file.mimetype || 'image/jpeg', file.buffer.toString('base64')]);
  return `/img/${info.lastInsertRowid}`;
}
app.get('/img/:id', async (req, res, next) => {
  try {
    const row = await get('SELECT mime, data FROM images WHERE id = ?', [req.params.id]);
    if (!row) return res.status(404).send('Imagem não encontrada');
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    const original = Buffer.from(row.data, 'base64');
    const width = Math.min(1600, Math.max(320, parseInt(req.query.w, 10) || 0));
    if (sharp && width) {
      try {
        const resized = await sharp(original).rotate().resize({ width, withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
        res.set('Content-Type', 'image/jpeg');
        return res.send(resized);
      } catch (e) { /* usa a original */ }
    }
    res.set('Content-Type', row.mime || 'image/jpeg');
    res.send(original);
  } catch (e) { next(e); }
});

// ---- Auth ----
app.post('/api/auth/register', rateLimit(10, 15 * 60 * 1000), async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const birthDate = String(req.body.birth_date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || isNaN(new Date(birthDate))) return res.status(400).json({ error: 'Informe sua data de nascimento.' });
    if (!name || !email || !password) return res.status(400).json({ error: 'Preencha nome, e-mail e senha.' });
    if (password.length < 6) return res.status(400).json({ error: 'A senha precisa ter pelo menos 6 caracteres.' });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'E-mail inválido.' });
    if (await get('SELECT id FROM users WHERE email = ?', [email])) return res.status(409).json({ error: 'Já existe uma conta com esse e-mail.' });
    const isFirstUser = (await get('SELECT COUNT(*) AS n FROM users')).n === 0;
    const hash = bcrypt.hashSync(password, 10);
    const info = await run('INSERT INTO users (name, email, password_hash, is_admin, birth_date) VALUES (?, ?, ?, ?, ?)', [name, email, hash, isFirstUser ? 1 : 0, birthDate]);
    const user = await get('SELECT * FROM users WHERE id = ?', [info.lastInsertRowid]);
    res.status(201).json({ token: signToken(user), user: publicUser(user) });
  } catch (e) { next(e); }
});

app.post('/api/auth/login', rateLimit(20, 15 * 60 * 1000), async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const user = await get('SELECT * FROM users WHERE email = ?', [email]);
    if (!user || !bcrypt.compareSync(password, user.password_hash)) return res.status(401).json({ error: 'E-mail ou senha incorretos.' });
    res.json({ token: signToken(user), user: publicUser(user) });
  } catch (e) { next(e); }
});

app.get('/api/auth/me', optionalAuth, (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Não autenticada.' });
  res.json({ user: publicUser(req.user) });
});

app.put('/api/auth/profile', optionalAuth, requireAuth, upload.single('avatar'), async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const bio = String(req.body.bio || '').slice(0, 300);
    if (!name) return res.status(400).json({ error: 'Informe seu nome.' });
    const avatar_url = req.file ? await saveImage(req.file) : req.user.avatar_url;
    const birthDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.birth_date || '')) ? String(req.body.birth_date) : req.user.birth_date;
    await run('UPDATE users SET name = ?, bio = ?, avatar_url = ?, birth_date = ? WHERE id = ?', [name, bio, avatar_url, birthDate, req.user.id]);
    const user = await get('SELECT * FROM users WHERE id = ?', [req.user.id]);
    res.json({ user: publicUser(user) });
  } catch (e) { next(e); }
});

app.get('/api/health', (_req, res) => res.json({ ok: true, name: 'Lua Toon' }));
app.get('/api/genres', async (_req, res, next) => {
  try {
    const rows = await all('SELECT genres FROM manhwas WHERE COALESCE(is_adult,0) = 0');
    const set = new Set();
    rows.forEach(r => JSON.parse(r.genres || '[]').forEach(g => set.add(g)));
    res.json({ genres: [...set].sort((a, b) => a.localeCompare(b, 'pt-BR')) });
  } catch (e) { next(e); }
});

// ---- Manhwas ----
app.get('/api/manhwas', optionalAuth, async (req, res, next) => {
  try {
    const { search = '', genre = '', status = '', origin = '', sort = 'recent' } = req.query;
    const where = []; const params = [];
    if (!isAdultUser(req.user)) where.push('COALESCE(m.is_adult,0) = 0');
    if (search) { where.push('(m.title LIKE ? OR m.author LIKE ? OR m.synopsis LIKE ?)'); params.push(`%${search}%`, `%${search}%`, `%${search}%`); }
    if (status) { where.push('m.status = ?'); params.push(status); }
    if (origin) { where.push('m.origin = ?'); params.push(origin); }
    if (genre) { where.push('m.genres LIKE ?'); params.push(`%"${genre}"%`); }
    const orderBy = { recent: 'm.updated_at DESC, m.id DESC', rating: 'avg_rating DESC, m.updated_at DESC', favorites: 'favorite_count DESC, m.updated_at DESC', title: 'm.title COLLATE NOCASE ASC' }[sort] || 'm.updated_at DESC, m.id DESC';
    const rows = await all(`${MANHWA_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${orderBy}`, params);
    res.json({ manhwas: await manhwaRows(rows, req.user && req.user.id) });
  } catch (e) { next(e); }
});

app.get('/api/home', optionalAuth, async (req, res, next) => {
  try {
    const uid = req.user && req.user.id;
    const rows = await all(`${MANHWA_SELECT} ${isAdultUser(req.user) ? '' : 'WHERE COALESCE(m.is_adult,0) = 0'} ORDER BY m.updated_at DESC`);
    const byRating = [...rows].sort((a, b) => (b.avg_rating || 0) - (a.avg_rating || 0)).slice(0, 10);
    const byFav = [...rows].sort((a, b) => b.favorite_count - a.favorite_count).slice(0, 10);
    const featured = byFav[0] || rows[0] || null;
    res.json({
      featured: featured ? await manhwaRow(featured, uid) : null,
      recent: await manhwaRows(rows.slice(0, 12), uid),
      top_rated: await manhwaRows(byRating, uid),
      most_favorited: await manhwaRows(byFav, uid),
      total: rows.length,
    });
  } catch (e) { next(e); }
});

app.post('/api/manhwas', optionalAuth, requireAdmin, upload.single('cover'), async (req, res, next) => {
  try {
    const title = String(req.body.title || '').trim();
    if (!title) return res.status(400).json({ error: 'Informe o título do manhwa.' });
    const author = String(req.body.author || 'Maria').trim() || 'Maria';
    const synopsis = String(req.body.synopsis || '').slice(0, 2000);
    const genres = parseGenres(req.body.genres);
    const status = ['Em andamento', 'Concluído', 'Pausado'].includes(req.body.status) ? req.body.status : 'Em andamento';
    const origin = String(req.body.origin || 'Meu (eu que fiz)');
    const cover_url = req.file ? await saveImage(req.file) : (req.body.cover_url || null);
    const isAdult = ['1','true','on'].includes(String(req.body.is_adult || '').toLowerCase()) ? 1 : 0;
    const info = await run('INSERT INTO manhwas (title, author, synopsis, genres, status, origin, cover_url, created_by, is_adult) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [title, author, synopsis, JSON.stringify(genres), status, origin, cover_url, req.user.id, isAdult]);
    const row = await get(`${MANHWA_SELECT} WHERE m.id = ?`, [info.lastInsertRowid]);
    res.status(201).json({ manhwa: await manhwaRow(row, req.user.id) });
  } catch (e) { next(e); }
});

app.get('/api/manhwas/:id', optionalAuth, async (req, res, next) => {
  try {
    const row = await get(`${MANHWA_SELECT} WHERE m.id = ?`, [req.params.id]);
    if (!row) return res.status(404).json({ error: 'Manhwa não encontrado.' });
    if (row.is_adult && !isAdultUser(req.user)) return res.status(403).json({ error: 'Conteúdo para maiores de 18 anos. Entre com uma conta de maior de idade para ler.' });
    const chapters = await all('SELECT c.*, (SELECT COUNT(*) FROM pages WHERE chapter_id = c.id) AS page_count FROM chapters c WHERE c.manhwa_id = ? ORDER BY c.number ASC', [row.id]);
    res.json({ manhwa: await manhwaRow(row, req.user && req.user.id), chapters });
  } catch (e) { next(e); }
});

app.put('/api/manhwas/:id', optionalAuth, requireAdmin, upload.single('cover'), async (req, res, next) => {
  try {
    const existing = await get('SELECT * FROM manhwas WHERE id = ?', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Manhwa não encontrado.' });
    const title = String(req.body.title || existing.title).trim();
    const author = String(req.body.author || existing.author).trim();
    const synopsis = req.body.synopsis !== undefined ? String(req.body.synopsis).slice(0, 2000) : existing.synopsis;
    const genres = req.body.genres !== undefined ? parseGenres(req.body.genres) : JSON.parse(existing.genres || '[]');
    const status = req.body.status || existing.status;
    const origin = req.body.origin || existing.origin;
    const cover_url = req.file ? await saveImage(req.file) : existing.cover_url;
    const isAdult = req.body.is_adult !== undefined ? (['1','true','on'].includes(String(req.body.is_adult).toLowerCase()) ? 1 : 0) : (existing.is_adult || 0);
    await run("UPDATE manhwas SET title = ?, author = ?, synopsis = ?, genres = ?, status = ?, origin = ?, cover_url = ?, is_adult = ?, updated_at = datetime('now') WHERE id = ?",
      [title, author, synopsis, JSON.stringify(genres), status, origin, cover_url, isAdult, req.params.id]);
    const row = await get(`${MANHWA_SELECT} WHERE m.id = ?`, [req.params.id]);
    res.json({ manhwa: await manhwaRow(row, req.user.id) });
  } catch (e) { next(e); }
});

app.delete('/api/manhwas/:id', optionalAuth, requireAdmin, async (req, res, next) => {
  try {
    const existing = await get('SELECT * FROM manhwas WHERE id = ?', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Manhwa não encontrado.' });
    await run('DELETE FROM manhwas WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ---- Capítulos e páginas ----
app.post('/api/manhwas/:id/chapters', optionalAuth, requireAdmin, upload.array('pages', 100), async (req, res, next) => {
  try {
    const manhwa = await get('SELECT * FROM manhwas WHERE id = ?', [req.params.id]);
    if (!manhwa) return res.status(404).json({ error: 'Manhwa não encontrado.' });
    let number = parseInt(req.body.number, 10);
    if (!Number.isFinite(number)) {
      const max = await get('SELECT MAX(number) AS m FROM chapters WHERE manhwa_id = ?', [req.params.id]);
      number = (max && max.m ? max.m : 0) + 1;
    }
    const title = String(req.body.title || '').slice(0, 200);
    let info;
    try {
      info = await run('INSERT INTO chapters (manhwa_id, number, title) VALUES (?, ?, ?)', [req.params.id, number, title]);
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: `Já existe o capítulo ${number} neste manhwa.` });
      throw e;
    }
    const chapterId = info.lastInsertRowid;
    const files = [...(req.files || [])].sort((a, b) => String(a.originalname || '').localeCompare(String(b.originalname || ''), undefined, { numeric: true, sensitivity: 'base' }));
    for (let i = 0; i < files.length; i++) {
      const url = await saveImage(files[i]);
      await run('INSERT INTO pages (chapter_id, image_url, position) VALUES (?, ?, ?)', [chapterId, url, i]);
    }
    await run("UPDATE manhwas SET updated_at = datetime('now') WHERE id = ?", [req.params.id]);
    res.status(201).json({ chapter: { id: chapterId, manhwa_id: Number(req.params.id), number, title, page_count: files.length } });
  } catch (e) { next(e); }
});

app.get('/api/manhwas/:id/chapters/:chapterId', optionalAuth, async (req, res, next) => {
  try {
    const chapter = await get('SELECT * FROM chapters WHERE id = ? AND manhwa_id = ?', [req.params.chapterId, req.params.id]);
    if (!chapter) return res.status(404).json({ error: 'Capítulo não encontrado.' });
    const mw = await get('SELECT is_adult FROM manhwas WHERE id = ?', [req.params.id]);
    if (mw && mw.is_adult && !isAdultUser(req.user)) return res.status(403).json({ error: 'Conteúdo para maiores de 18 anos.' });
    const pages = await all('SELECT * FROM pages WHERE chapter_id = ? ORDER BY position ASC, id ASC', [chapter.id]);
    const prev = await get('SELECT id, number, title FROM chapters WHERE manhwa_id = ? AND number < ? ORDER BY number DESC LIMIT 1', [req.params.id, chapter.number]);
    const nextCh = await get('SELECT id, number, title FROM chapters WHERE manhwa_id = ? AND number > ? ORDER BY number ASC LIMIT 1', [req.params.id, chapter.number]);
    res.json({ chapter: { ...chapter, pages }, prev: prev || null, next: nextCh || null });
  } catch (e) { next(e); }
});

app.put('/api/chapters/:id', optionalAuth, requireAdmin, async (req, res, next) => {
  try {
    const chapter = await get('SELECT * FROM chapters WHERE id = ?', [req.params.id]);
    if (!chapter) return res.status(404).json({ error: 'Capítulo não encontrado.' });
    const title = req.body.title !== undefined ? String(req.body.title).slice(0, 200) : chapter.title;
    const number = req.body.number !== undefined ? parseInt(req.body.number, 10) : chapter.number;
    await run('UPDATE chapters SET title = ?, number = ? WHERE id = ?', [title, number, req.params.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.delete('/api/chapters/:id', optionalAuth, requireAdmin, async (req, res, next) => {
  try {
    const chapter = await get('SELECT * FROM chapters WHERE id = ?', [req.params.id]);
    if (!chapter) return res.status(404).json({ error: 'Capítulo não encontrado.' });
    await run('DELETE FROM chapters WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.post('/api/chapters/:id/pages', optionalAuth, requireAdmin, upload.array('pages', 100), async (req, res, next) => {
  try {
    const chapter = await get('SELECT * FROM chapters WHERE id = ?', [req.params.id]);
    if (!chapter) return res.status(404).json({ error: 'Capítulo não encontrado.' });
    const max = await get('SELECT MAX(position) AS m FROM pages WHERE chapter_id = ?', [req.params.id]);
    let pos = (max && max.m !== null ? max.m : -1) + 1;
    for (const f of [...(req.files || [])].sort((a, b) => String(a.originalname || '').localeCompare(String(b.originalname || ''), undefined, { numeric: true, sensitivity: 'base' }))) {
      const url = await saveImage(f);
      await run('INSERT INTO pages (chapter_id, image_url, position) VALUES (?, ?, ?)', [chapter.id, url, pos++]);
    }
    res.status(201).json({ added: (req.files || []).length });
  } catch (e) { next(e); }
});

app.put('/api/chapters/:id/pages/reorder', optionalAuth, requireAdmin, async (req, res, next) => {
  try {
    const pageIds = Array.isArray(req.body.pageIds) ? req.body.pageIds : [];
    for (let i = 0; i < pageIds.length; i++) await run('UPDATE pages SET position = ? WHERE id = ? AND chapter_id = ?', [i, pageIds[i], req.params.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.delete('/api/pages/:id', optionalAuth, requireAdmin, async (req, res, next) => {
  try { await run('DELETE FROM pages WHERE id = ?', [req.params.id]); res.json({ ok: true }); } catch (e) { next(e); }
});

// ---- Favoritos, avaliações, comentários, continue lendo ----
app.post('/api/manhwas/:id/favorite', optionalAuth, requireAuth, async (req, res, next) => {
  try {
    const manhwa = await get('SELECT id FROM manhwas WHERE id = ?', [req.params.id]);
    if (!manhwa) return res.status(404).json({ error: 'Manhwa não encontrado.' });
    const existing = await get('SELECT id FROM favorites WHERE user_id = ? AND manhwa_id = ?', [req.user.id, req.params.id]);
    if (existing) await run('DELETE FROM favorites WHERE id = ?', [existing.id]);
    else await run('INSERT INTO favorites (user_id, manhwa_id) VALUES (?, ?)', [req.user.id, req.params.id]);
    const count = (await get('SELECT COUNT(*) AS n FROM favorites WHERE manhwa_id = ?', [req.params.id])).n;
    res.json({ favorited: !existing, favorite_count: count });
  } catch (e) { next(e); }
});

app.get('/api/me/favorites', optionalAuth, requireAuth, async (req, res, next) => {
  try {
    const rows = await all(`${MANHWA_SELECT} JOIN favorites f ON f.manhwa_id = m.id WHERE f.user_id = ? ORDER BY f.created_at DESC`, [req.user.id]);
    res.json({ manhwas: await manhwaRows(rows, req.user.id) });
  } catch (e) { next(e); }
});

app.post('/api/manhwas/:id/rate', optionalAuth, requireAuth, async (req, res, next) => {
  try {
    const stars = parseInt(req.body.stars, 10);
    if (!Number.isFinite(stars) || stars < 1 || stars > 5) return res.status(400).json({ error: 'Avalie de 1 a 5 estrelas.' });
    const manhwa = await get('SELECT id FROM manhwas WHERE id = ?', [req.params.id]);
    if (!manhwa) return res.status(404).json({ error: 'Manhwa não encontrado.' });
    await run('INSERT INTO ratings (user_id, manhwa_id, stars) VALUES (?, ?, ?) ON CONFLICT(user_id, manhwa_id) DO UPDATE SET stars = excluded.stars', [req.user.id, req.params.id, stars]);
    const avg = await get('SELECT ROUND(AVG(stars), 1) AS avg, COUNT(*) AS n FROM ratings WHERE manhwa_id = ?', [req.params.id]);
    res.json({ user_rating: stars, avg_rating: avg.avg, rating_count: avg.n });
  } catch (e) { next(e); }
});

function commentShape(c) {
  return { id: c.id, user_id: c.user_id, user_name: c.user_name, user_avatar: c.user_avatar || null, manhwa_id: c.manhwa_id, chapter_id: c.chapter_id, text: c.text, created_at: c.created_at };
}
app.post('/api/manhwas/:id/comments', optionalAuth, requireAuth, async (req, res, next) => {
  try {
    const text = String(req.body.text || '').trim().slice(0, 1000);
    if (!text) return res.status(400).json({ error: 'Escreva um comentário.' });
    const info = await run('INSERT INTO comments (user_id, manhwa_id, text) VALUES (?, ?, ?)', [req.user.id, req.params.id, text]);
    const c = await get('SELECT c.*, u.name AS user_name, u.avatar_url AS user_avatar FROM comments c JOIN users u ON u.id = c.user_id WHERE c.id = ?', [info.lastInsertRowid]);
    res.status(201).json({ comment: commentShape(c) });
  } catch (e) { next(e); }
});
app.get('/api/manhwas/:id/comments', async (req, res, next) => {
  try {
    const rows = await all('SELECT c.*, u.name AS user_name, u.avatar_url AS user_avatar FROM comments c JOIN users u ON u.id = c.user_id WHERE c.manhwa_id = ? AND c.chapter_id IS NULL ORDER BY c.created_at DESC', [req.params.id]);
    res.json({ comments: rows.map(commentShape) });
  } catch (e) { next(e); }
});
app.post('/api/chapters/:id/comments', optionalAuth, requireAuth, async (req, res, next) => {
  try {
    const chapter = await get('SELECT * FROM chapters WHERE id = ?', [req.params.id]);
    if (!chapter) return res.status(404).json({ error: 'Capítulo não encontrado.' });
    const text = String(req.body.text || '').trim().slice(0, 1000);
    if (!text) return res.status(400).json({ error: 'Escreva um comentário.' });
    const info = await run('INSERT INTO comments (user_id, manhwa_id, chapter_id, text) VALUES (?, ?, ?, ?)', [req.user.id, chapter.manhwa_id, chapter.id, text]);
    const c = await get('SELECT c.*, u.name AS user_name, u.avatar_url AS user_avatar FROM comments c JOIN users u ON u.id = c.user_id WHERE c.id = ?', [info.lastInsertRowid]);
    res.status(201).json({ comment: commentShape(c) });
  } catch (e) { next(e); }
});
app.get('/api/chapters/:id/comments', async (req, res, next) => {
  try {
    const rows = await all('SELECT c.*, u.name AS user_name, u.avatar_url AS user_avatar FROM comments c JOIN users u ON u.id = c.user_id WHERE c.chapter_id = ? ORDER BY c.created_at DESC', [req.params.id]);
    res.json({ comments: rows.map(commentShape) });
  } catch (e) { next(e); }
});
app.delete('/api/comments/:id', optionalAuth, requireAuth, async (req, res, next) => {
  try {
    const c = await get('SELECT * FROM comments WHERE id = ?', [req.params.id]);
    if (!c) return res.status(404).json({ error: 'Comentário não encontrado.' });
    if (c.user_id !== req.user.id && !req.user.is_admin) return res.status(403).json({ error: 'Você não pode apagar este comentário.' });
    await run('DELETE FROM comments WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

app.post('/api/reading/:manhwaId/:chapterId', optionalAuth, requireAuth, async (req, res, next) => {
  try {
    await run("INSERT INTO reading_history (user_id, manhwa_id, chapter_id, updated_at) VALUES (?, ?, ?, datetime('now')) ON CONFLICT(user_id, manhwa_id) DO UPDATE SET chapter_id = excluded.chapter_id, updated_at = datetime('now')",
      [req.user.id, req.params.manhwaId, req.params.chapterId]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
app.get('/api/me/continue-reading', optionalAuth, requireAuth, async (req, res, next) => {
  try {
    const rows = await all(`${MANHWA_SELECT} JOIN reading_history rh ON rh.manhwa_id = m.id WHERE rh.user_id = ? ORDER BY rh.updated_at DESC LIMIT 10`, [req.user.id]);
    const items = [];
    for (const r of rows) {
      const h = await get('SELECT chapter_id FROM reading_history WHERE user_id = ? AND manhwa_id = ?', [req.user.id, r.id]);
      const ch = h ? await get('SELECT id, number, title FROM chapters WHERE id = ?', [h.chapter_id]) : null;
      items.push({ manhwa: await manhwaRow(r, req.user.id), chapter: ch });
    }
    res.json({ items });
  } catch (e) { next(e); }
});

app.get('/api/me/recommendations', optionalAuth, requireAuth, async (req, res, next) => {
  try {
    const favRows = await all('SELECT m.genres FROM favorites f JOIN manhwas m ON m.id = f.manhwa_id WHERE f.user_id = ?', [req.user.id]);
    const favGenres = favRows.flatMap(r => JSON.parse(r.genres || '[]'));
    if (!favGenres.length) {
      const rows = await all(`${MANHWA_SELECT} ORDER BY favorite_count DESC, avg_rating DESC LIMIT 8`);
      return res.json({ manhwas: await manhwaRows(rows, req.user.id), reason: 'Os mais favoritados do Lua Toon' });
    }
    const rows = await all(`${MANHWA_SELECT}`);
    const scored = [];
    for (const m of rows) {
      const isFav = await get('SELECT 1 AS x FROM favorites WHERE user_id = ? AND manhwa_id = ?', [req.user.id, m.id]);
      if (isFav) continue;
      const score = JSON.parse(m.genres || '[]').filter(g => favGenres.includes(g)).length;
      if (score > 0) scored.push({ m, score });
    }
    scored.sort((a, b) => b.score - a.score || (b.m.avg_rating || 0) - (a.m.avg_rating || 0));
    res.json({ manhwas: await manhwaRows(scored.slice(0, 8).map(x => x.m), req.user.id), reason: 'Porque você favoritou esses gêneros' });
  } catch (e) { next(e); }
});

// ---- Site estático ----
app.use(express.static(path.join(__dirname, 'public')));
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Rota não encontrada.' });
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(400).json({ error: err.message || 'Algo deu errado.' });
});

initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`[Lua Toon] No ar em http://localhost:${PORT}`);
      console.log('[Lua Toon] Banco permanente no Turso.');
    });
  })
  .catch(err => {
    console.error('[Lua Toon] Erro ao ligar no banco:', err);
    process.exit(1);
  });
