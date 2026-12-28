// Lua Toon — servidor (Express + SQLite + JWT + uploads)
// Leitura sob a luz da lua.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const express = require('express');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'lua-toon-chave-de-desenvolvimento-troque-em-producao';
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const COVERS_DIR = path.join(UPLOADS_DIR, 'covers');
const PAGES_DIR = path.join(UPLOADS_DIR, 'pages');
const AVATARS_DIR = path.join(UPLOADS_DIR, 'avatars');
for (const d of [DATA_DIR, UPLOADS_DIR, COVERS_DIR, PAGES_DIR, AVATARS_DIR]) fs.mkdirSync(d, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'lua-toon.db'));
db.pragma('foreign_keys = ON');
db.pragma('journal_mode = WAL');

db.exec(`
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
`);
try { db.exec('ALTER TABLE users ADD COLUMN avatar_url TEXT'); } catch (e) {}

// ---- Conta administradora inicial (via variáveis de ambiente) ----
function ensureAdmin() {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || '';
  if (!email || !password) return;
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(existing.id);
    return;
  }
  const hash = bcrypt.hashSync(password, 10);
  db.prepare("INSERT INTO users (name, email, password_hash, is_admin) VALUES (?, ?, ?, 1)")
    .run('Maria (admin)', email, hash);
  console.log(`[Lua Toon] Conta admin criada: ${email}`);
}
ensureAdmin();

// ---- Helpers ----
const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static(UPLOADS_DIR));

function publicUser(u) {
  if (!u) return null;
  return { id: u.id, name: u.name, email: u.email, bio: u.bio || '', avatar_url: u.avatar_url || null, is_admin: !!u.is_admin, created_at: u.created_at };
}
function signToken(user) {
  return jwt.sign({ id: user.id, email: user.email, is_admin: !!user.is_admin }, JWT_SECRET, { expiresIn: '30d' });
}
function optionalAuth(req, _res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  req.user = null;
  if (token) {
    try {
      const payload = jwt.verify(token, JWT_SECRET);
      req.user = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.id) || null;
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
    try { const j = JSON.parse(input); if (Array.isArray(j)) return j.map(String).map(s => s.trim()).filter(Boolean); } catch { /* não é JSON */ }
    return input.split(',').map(s => s.trim()).filter(Boolean);
  }
  return [];
}
function manhwaRow(row, userId) {
  if (!row) return null;
  const out = { ...row, genres: JSON.parse(row.genres || '[]') };
  out.avg_rating = row.avg_rating ? Number(Number(row.avg_rating).toFixed(1)) : null;
  out.rating_count = Number(row.rating_count || 0);
  out.favorite_count = Number(row.favorite_count || 0);
  out.chapter_count = Number(row.chapter_count || 0);
  if (userId) {
    out.is_favorite = !!db.prepare('SELECT 1 FROM favorites WHERE user_id = ? AND manhwa_id = ?').get(userId, row.id);
    const r = db.prepare('SELECT stars FROM ratings WHERE user_id = ? AND manhwa_id = ?').get(userId, row.id);
    out.user_rating = r ? r.stars : null;
  }
  return out;
}
const MANHWA_SELECT = `
  SELECT m.*,
    (SELECT ROUND(AVG(stars), 1) FROM ratings WHERE manhwa_id = m.id) AS avg_rating,
    (SELECT COUNT(*) FROM ratings WHERE manhwa_id = m.id) AS rating_count,
    (SELECT COUNT(*) FROM favorites WHERE manhwa_id = m.id) AS favorite_count,
    (SELECT COUNT(*) FROM chapters WHERE manhwa_id = m.id) AS chapter_count
  FROM manhwas m`;

// ---- Uploads ----
const storage = multer.diskStorage({
  destination: (req, _file, cb) => cb(null, req.uploadDir || COVERS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
    cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^image\//.test(file.mimetype)) cb(null, true);
    else cb(new Error('Envie apenas imagens (JPG, PNG ou WebP).'));
  },
});
function uploadDir(dir) {
  return (req, _res, next) => { req.uploadDir = dir; next(); };
}

// ---- Auth ----
app.post('/api/auth/register', (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!name || !email || !password) return res.status(400).json({ error: 'Preencha nome, e-mail e senha.' });
  if (password.length < 6) return res.status(400).json({ error: 'A senha precisa ter pelo menos 6 caracteres.' });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'E-mail inválido.' });
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
    return res.status(409).json({ error: 'Já existe uma conta com esse e-mail.' });
  }
  const isFirstUser = db.prepare('SELECT COUNT(*) AS n FROM users').get().n === 0;
  const hash = bcrypt.hashSync(password, 10);
  const info = db.prepare('INSERT INTO users (name, email, password_hash, is_admin) VALUES (?, ?, ?, ?)')
    .run(name, email, hash, isFirstUser ? 1 : 0);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json({ token: signToken(user), user: publicUser(user) });
});

app.post('/api/auth/login', (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'E-mail ou senha incorretos.' });
  }
  res.json({ token: signToken(user), user: publicUser(user) });
});

app.get('/api/auth/me', optionalAuth, (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Não autenticada.' });
  res.json({ user: publicUser(req.user) });
});

app.put('/api/auth/profile', optionalAuth, requireAuth, uploadDir(AVATARS_DIR), upload.single('avatar'), (req, res) => {
  const name = String(req.body.name || '').trim();
  const bio = String(req.body.bio || '').slice(0, 300);
  if (!name) return res.status(400).json({ error: 'Informe seu nome.' });
  const avatar_url = req.file ? `/uploads/avatars/${req.file.filename}` : req.user.avatar_url;
  db.prepare('UPDATE users SET name = ?, bio = ?, avatar_url = ? WHERE id = ?').run(name, bio, avatar_url, req.user.id);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ user: publicUser(user) });
});

app.get('/api/health', (_req, res) => res.json({ ok: true, name: 'Lua Toon' }));
app.get('/api/genres', (_req, res) => {
  const rows = db.prepare('SELECT genres FROM manhwas').all();
  const set = new Set();
  rows.forEach(r => JSON.parse(r.genres || '[]').forEach(g => set.add(g)));
  res.json({ genres: [...set].sort((a, b) => a.localeCompare(b, 'pt-BR')) });
});

// ---- Manhwas (biblioteca) ----
app.get('/api/manhwas', optionalAuth, (req, res) => {
  const { search = '', genre = '', status = '', origin = '', sort = 'recent' } = req.query;
  const where = [];
  const params = [];
  if (search) { where.push('(m.title LIKE ? OR m.author LIKE ? OR m.synopsis LIKE ?)'); params.push(`%${search}%`, `%${search}%`, `%${search}%`); }
  if (status) { where.push('m.status = ?'); params.push(status); }
  if (origin) { where.push('m.origin = ?'); params.push(origin); }
  if (genre) { where.push('m.genres LIKE ?'); params.push(`%"${genre}"%`); }
  const orderBy = {
    recent: 'm.updated_at DESC, m.id DESC',
    rating: 'avg_rating DESC, m.updated_at DESC',
    favorites: 'favorite_count DESC, m.updated_at DESC',
    title: 'm.title COLLATE NOCASE ASC',
  }[sort] || 'm.updated_at DESC, m.id DESC';
  const rows = db.prepare(`${MANHWA_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${orderBy}`).all(...params);
  res.json({ manhwas: rows.map(r => manhwaRow(r, req.user && req.user.id)) });
});

app.get('/api/home', optionalAuth, (req, res) => {
  const uid = req.user && req.user.id;
  const all = db.prepare(`${MANHWA_SELECT} ORDER BY m.updated_at DESC`).all();
  const byRating = [...all].sort((a, b) => (b.avg_rating || 0) - (a.avg_rating || 0)).slice(0, 10);
  const byFav = [...all].sort((a, b) => b.favorite_count - a.favorite_count).slice(0, 10);
  const featured = byFav[0] || all[0] || null;
  res.json({
    featured: featured ? manhwaRow(featured, uid) : null,
    recent: all.slice(0, 12).map(r => manhwaRow(r, uid)),
    top_rated: byRating.map(r => manhwaRow(r, uid)),
    most_favorited: byFav.map(r => manhwaRow(r, uid)),
    total: all.length,
  });
});

app.post('/api/manhwas', optionalAuth, requireAdmin, uploadDir(COVERS_DIR), upload.single('cover'), (req, res) => {
  const title = String(req.body.title || '').trim();
  if (!title) return res.status(400).json({ error: 'Informe o título do manhwa.' });
  const author = String(req.body.author || 'Maria').trim() || 'Maria';
  const synopsis = String(req.body.synopsis || '').slice(0, 2000);
  const genres = parseGenres(req.body.genres);
  const status = ['Em andamento', 'Concluído', 'Pausado'].includes(req.body.status) ? req.body.status : 'Em andamento';
  const origin = String(req.body.origin || 'Meu (eu que fiz)');
  const cover_url = req.file ? `/uploads/covers/${req.file.filename}` : (req.body.cover_url || null);
  const info = db.prepare(
    'INSERT INTO manhwas (title, author, synopsis, genres, status, origin, cover_url, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(title, author, synopsis, JSON.stringify(genres), status, origin, cover_url, req.user.id);
  const row = db.prepare(`${MANHWA_SELECT} WHERE m.id = ?`).get(info.lastInsertRowid);
  res.status(201).json({ manhwa: manhwaRow(row, req.user.id) });
});

app.get('/api/manhwas/:id', optionalAuth, (req, res) => {
  const row = db.prepare(`${MANHWA_SELECT} WHERE m.id = ?`).get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Manhwa não encontrado.' });
  const chapters = db.prepare(
    'SELECT c.*, (SELECT COUNT(*) FROM pages WHERE chapter_id = c.id) AS page_count FROM chapters c WHERE c.manhwa_id = ? ORDER BY c.number ASC'
  ).all(row.id);
  res.json({ manhwa: manhwaRow(row, req.user && req.user.id), chapters });
});

app.put('/api/manhwas/:id', optionalAuth, requireAdmin, uploadDir(COVERS_DIR), upload.single('cover'), (req, res) => {
  const existing = db.prepare('SELECT * FROM manhwas WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Manhwa não encontrado.' });
  const title = String(req.body.title || existing.title).trim();
  const author = String(req.body.author || existing.author).trim();
  const synopsis = req.body.synopsis !== undefined ? String(req.body.synopsis).slice(0, 2000) : existing.synopsis;
  const genres = req.body.genres !== undefined ? parseGenres(req.body.genres) : JSON.parse(existing.genres || '[]');
  const status = req.body.status || existing.status;
  const origin = req.body.origin || existing.origin;
  const cover_url = req.file ? `/uploads/covers/${req.file.filename}` : existing.cover_url;
  db.prepare(
    "UPDATE manhwas SET title = ?, author = ?, synopsis = ?, genres = ?, status = ?, origin = ?, cover_url = ?, updated_at = datetime('now') WHERE id = ?"
  ).run(title, author, synopsis, JSON.stringify(genres), status, origin, cover_url, req.params.id);
  const row = db.prepare(`${MANHWA_SELECT} WHERE m.id = ?`).get(req.params.id);
  res.json({ manhwa: manhwaRow(row, req.user.id) });
});

app.delete('/api/manhwas/:id', optionalAuth, requireAdmin, (req, res) => {
  const existing = db.prepare('SELECT * FROM manhwas WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Manhwa não encontrado.' });
  db.prepare('DELETE FROM manhwas WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---- Capítulos e páginas ----
app.post('/api/manhwas/:id/chapters', optionalAuth, requireAdmin, uploadDir(PAGES_DIR), upload.array('pages', 100), (req, res) => {
  const manhwa = db.prepare('SELECT * FROM manhwas WHERE id = ?').get(req.params.id);
  if (!manhwa) return res.status(404).json({ error: 'Manhwa não encontrado.' });
  let number = parseInt(req.body.number, 10);
  if (!Number.isFinite(number)) {
    const max = db.prepare('SELECT MAX(number) AS m FROM chapters WHERE manhwa_id = ?').get(req.params.id);
    number = (max && max.m ? max.m : 0) + 1;
  }
  const title = String(req.body.title || '').slice(0, 200);
  try {
    const info = db.prepare('INSERT INTO chapters (manhwa_id, number, title) VALUES (?, ?, ?)').run(req.params.id, number, title);
    const chapterId = info.lastInsertRowid;
    const insertPage = db.prepare('INSERT INTO pages (chapter_id, image_url, position) VALUES (?, ?, ?)');
    (req.files || []).forEach((f, i) => insertPage.run(chapterId, `/uploads/pages/${f.filename}`, i));
    db.prepare("UPDATE manhwas SET updated_at = datetime('now') WHERE id = ?").run(req.params.id);
    res.status(201).json({ chapter: { id: chapterId, manhwa_id: Number(req.params.id), number, title, page_count: (req.files || []).length } });
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: `Já existe o capítulo ${number} neste manhwa.` });
    throw e;
  }
});

app.get('/api/manhwas/:id/chapters/:chapterId', optionalAuth, (req, res) => {
  const chapter = db.prepare('SELECT * FROM chapters WHERE id = ? AND manhwa_id = ?').get(req.params.chapterId, req.params.id);
  if (!chapter) return res.status(404).json({ error: 'Capítulo não encontrado.' });
  const pages = db.prepare('SELECT * FROM pages WHERE chapter_id = ? ORDER BY position ASC, id ASC').all(chapter.id);
  const prev = db.prepare('SELECT id, number, title FROM chapters WHERE manhwa_id = ? AND number < ? ORDER BY number DESC LIMIT 1').get(req.params.id, chapter.number);
  const next = db.prepare('SELECT id, number, title FROM chapters WHERE manhwa_id = ? AND number > ? ORDER BY number ASC LIMIT 1').get(req.params.id, chapter.number);
  res.json({ chapter: { ...chapter, pages }, prev: prev || null, next: next || null });
});

app.put('/api/chapters/:id', optionalAuth, requireAdmin, (req, res) => {
  const chapter = db.prepare('SELECT * FROM chapters WHERE id = ?').get(req.params.id);
  if (!chapter) return res.status(404).json({ error: 'Capítulo não encontrado.' });
  const title = req.body.title !== undefined ? String(req.body.title).slice(0, 200) : chapter.title;
  const number = req.body.number !== undefined ? parseInt(req.body.number, 10) : chapter.number;
  db.prepare('UPDATE chapters SET title = ?, number = ? WHERE id = ?').run(title, number, req.params.id);
  res.json({ ok: true });
});

app.delete('/api/chapters/:id', optionalAuth, requireAdmin, (req, res) => {
  const chapter = db.prepare('SELECT * FROM chapters WHERE id = ?').get(req.params.id);
  if (!chapter) return res.status(404).json({ error: 'Capítulo não encontrado.' });
  db.prepare('DELETE FROM chapters WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.post('/api/chapters/:id/pages', optionalAuth, requireAdmin, uploadDir(PAGES_DIR), upload.array('pages', 100), (req, res) => {
  const chapter = db.prepare('SELECT * FROM chapters WHERE id = ?').get(req.params.id);
  if (!chapter) return res.status(404).json({ error: 'Capítulo não encontrado.' });
  const max = db.prepare('SELECT MAX(position) AS m FROM pages WHERE chapter_id = ?').get(req.params.id);
  let pos = (max && max.m !== null ? max.m : -1) + 1;
  const insertPage = db.prepare('INSERT INTO pages (chapter_id, image_url, position) VALUES (?, ?, ?)');
  (req.files || []).forEach(f => insertPage.run(chapter.id, `/uploads/pages/${f.filename}`, pos++));
  res.status(201).json({ added: (req.files || []).length });
});

app.put('/api/chapters/:id/pages/reorder', optionalAuth, requireAdmin, (req, res) => {
  const pageIds = Array.isArray(req.body.pageIds) ? req.body.pageIds : [];
  const update = db.prepare('UPDATE pages SET position = ? WHERE id = ? AND chapter_id = ?');
  pageIds.forEach((pid, i) => update.run(i, pid, req.params.id));
  res.json({ ok: true });
});

app.delete('/api/pages/:id', optionalAuth, requireAdmin, (req, res) => {
  db.prepare('DELETE FROM pages WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---- Favoritos, avaliações, comentários, continue lendo ----
app.post('/api/manhwas/:id/favorite', optionalAuth, requireAuth, (req, res) => {
  const manhwa = db.prepare('SELECT id FROM manhwas WHERE id = ?').get(req.params.id);
  if (!manhwa) return res.status(404).json({ error: 'Manhwa não encontrado.' });
  const existing = db.prepare('SELECT id FROM favorites WHERE user_id = ? AND manhwa_id = ?').get(req.user.id, req.params.id);
  if (existing) db.prepare('DELETE FROM favorites WHERE id = ?').run(existing.id);
  else db.prepare('INSERT INTO favorites (user_id, manhwa_id) VALUES (?, ?)').run(req.user.id, req.params.id);
  const count = db.prepare('SELECT COUNT(*) AS n FROM favorites WHERE manhwa_id = ?').get(req.params.id).n;
  res.json({ favorited: !existing, favorite_count: count });
});

app.get('/api/me/favorites', optionalAuth, requireAuth, (req, res) => {
  const rows = db.prepare(`${MANHWA_SELECT} JOIN favorites f ON f.manhwa_id = m.id WHERE f.user_id = ? ORDER BY f.created_at DESC`).all(req.user.id);
  res.json({ manhwas: rows.map(r => manhwaRow(r, req.user.id)) });
});

app.post('/api/manhwas/:id/rate', optionalAuth, requireAuth, (req, res) => {
  const stars = parseInt(req.body.stars, 10);
  if (!Number.isFinite(stars) || stars < 1 || stars > 5) return res.status(400).json({ error: 'Avalie de 1 a 5 estrelas.' });
  const manhwa = db.prepare('SELECT id FROM manhwas WHERE id = ?').get(req.params.id);
  if (!manhwa) return res.status(404).json({ error: 'Manhwa não encontrado.' });
  db.prepare(
    'INSERT INTO ratings (user_id, manhwa_id, stars) VALUES (?, ?, ?) ON CONFLICT(user_id, manhwa_id) DO UPDATE SET stars = excluded.stars'
  ).run(req.user.id, req.params.id, stars);
  const avg = db.prepare('SELECT ROUND(AVG(stars), 1) AS avg, COUNT(*) AS n FROM ratings WHERE manhwa_id = ?').get(req.params.id);
  res.json({ user_rating: stars, avg_rating: avg.avg, rating_count: avg.n });
});

function commentShape(c) {
  return { id: c.id, user_id: c.user_id, user_name: c.user_name, manhwa_id: c.manhwa_id, chapter_id: c.chapter_id, text: c.text, created_at: c.created_at };
}
app.post('/api/manhwas/:id/comments', optionalAuth, requireAuth, (req, res) => {
  const text = String(req.body.text || '').trim().slice(0, 1000);
  if (!text) return res.status(400).json({ error: 'Escreva um comentário.' });
  const info = db.prepare('INSERT INTO comments (user_id, manhwa_id, text) VALUES (?, ?, ?)').run(req.user.id, req.params.id, text);
  const c = db.prepare('SELECT c.*, u.name AS user_name FROM comments c JOIN users u ON u.id = c.user_id WHERE c.id = ?').get(info.lastInsertRowid);
  res.status(201).json({ comment: commentShape(c) });
});
app.get('/api/manhwas/:id/comments', (req, res) => {
  const rows = db.prepare('SELECT c.*, u.name AS user_name FROM comments c JOIN users u ON u.id = c.user_id WHERE c.manhwa_id = ? AND c.chapter_id IS NULL ORDER BY c.created_at DESC').all(req.params.id);
  res.json({ comments: rows.map(commentShape) });
});
app.post('/api/chapters/:id/comments', optionalAuth, requireAuth, (req, res) => {
  const chapter = db.prepare('SELECT * FROM chapters WHERE id = ?').get(req.params.id);
  if (!chapter) return res.status(404).json({ error: 'Capítulo não encontrado.' });
  const text = String(req.body.text || '').trim().slice(0, 1000);
  if (!text) return res.status(400).json({ error: 'Escreva um comentário.' });
  const info = db.prepare('INSERT INTO comments (user_id, manhwa_id, chapter_id, text) VALUES (?, ?, ?, ?)').run(req.user.id, chapter.manhwa_id, chapter.id, text);
  const c = db.prepare('SELECT c.*, u.name AS user_name FROM comments c JOIN users u ON u.id = c.user_id WHERE c.id = ?').get(info.lastInsertRowid);
  res.status(201).json({ comment: commentShape(c) });
});
app.get('/api/chapters/:id/comments', (req, res) => {
  const rows = db.prepare('SELECT c.*, u.name AS user_name FROM comments c JOIN users u ON u.id = c.user_id WHERE c.chapter_id = ? ORDER BY c.created_at DESC').all(req.params.id);
  res.json({ comments: rows.map(commentShape) });
});
app.delete('/api/comments/:id', optionalAuth, requireAuth, (req, res) => {
  const c = db.prepare('SELECT * FROM comments WHERE id = ?').get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Comentário não encontrado.' });
  if (c.user_id !== req.user.id && !req.user.is_admin) return res.status(403).json({ error: 'Você não pode apagar este comentário.' });
  db.prepare('DELETE FROM comments WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.post('/api/reading/:manhwaId/:chapterId', optionalAuth, requireAuth, (req, res) => {
  db.prepare(
    "INSERT INTO reading_history (user_id, manhwa_id, chapter_id, updated_at) VALUES (?, ?, ?, datetime('now')) ON CONFLICT(user_id, manhwa_id) DO UPDATE SET chapter_id = excluded.chapter_id, updated_at = datetime('now')"
  ).run(req.user.id, req.params.manhwaId, req.params.chapterId);
  res.json({ ok: true });
});
app.get('/api/me/continue-reading', optionalAuth, requireAuth, (req, res) => {
  const rows = db.prepare(`
    ${MANHWA_SELECT}
    JOIN reading_history rh ON rh.manhwa_id = m.id
    WHERE rh.user_id = ? ORDER BY rh.updated_at DESC LIMIT 10`).all(req.user.id);
  const items = rows.map(r => {
    const h = db.prepare('SELECT chapter_id FROM reading_history WHERE user_id = ? AND manhwa_id = ?').get(req.user.id, r.id);
    const ch = h ? db.prepare('SELECT id, number, title FROM chapters WHERE id = ?').get(h.chapter_id) : null;
    return { manhwa: manhwaRow(r, req.user.id), chapter: ch };
  });
  res.json({ items });
});

app.get('/api/me/recommendations', optionalAuth, requireAuth, (req, res) => {
  const favGenres = db.prepare('SELECT m.genres FROM favorites f JOIN manhwas m ON m.id = f.manhwa_id WHERE f.user_id = ?').all(req.user.id)
    .flatMap(r => JSON.parse(r.genres || '[]'));
  if (!favGenres.length) {
    const rows = db.prepare(`${MANHWA_SELECT} ORDER BY favorite_count DESC, avg_rating DESC LIMIT 8`).all();
    return res.json({ manhwas: rows.map(r => manhwaRow(r, req.user.id)), reason: 'Os mais favoritados do Lua Toon' });
  }
  const all = db.prepare(`${MANHWA_SELECT}`).all();
  const scored = all
    .filter(m => !db.prepare('SELECT 1 FROM favorites WHERE user_id = ? AND manhwa_id = ?').get(req.user.id, m.id))
    .map(m => ({ m, score: JSON.parse(m.genres || '[]').filter(g => favGenres.includes(g)).length }))
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score || (b.m.avg_rating || 0) - (a.m.avg_rating || 0))
    .slice(0, 8);
  res.json({ manhwas: scored.map(x => manhwaRow(x.m, req.user.id)), reason: 'Porque você favoritou esses gêneros' });
});

// ---- Site estático (frontend) ----
app.use(express.static(path.join(__dirname, 'public')));
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Rota não encontrada.' });
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ---- Erros ----
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(400).json({ error: err.message || 'Algo deu errado.' });
});

app.listen(PORT, () => {
  console.log(`[Lua Toon] No ar em http://localhost:${PORT}`);
  console.log(`[Lua Toon] Banco de dados em ${path.join(DATA_DIR, 'lua-toon.db')}`);
});
