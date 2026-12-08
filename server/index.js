'use strict';
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const cfg = require('./config');
const { db } = require('./db');
const { sessionMiddleware, csrfProtect, hashSecret, generatePassword } = require('./security');
const { logActivity } = require('./logger');
const publicRoutes = require('./routes/public');
const voterRoutes = require('./routes/voter');
const { router: adminRoutes, createBackup } = require('./routes/admin');

const app = express();
if (cfg.TRUST_PROXY) app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      'default-src': ["'self'"],
      'script-src': ["'self'"],
      'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      'font-src': ["'self'", 'https://fonts.gstatic.com', 'data:'],
      'img-src': ["'self'", 'data:', 'blob:'],
      'connect-src': ["'self'"],
      'object-src': ["'none'"],
      'base-uri': ["'self'"],
      'form-action': ["'self'"],
      'frame-ancestors': ["'none'"],
    },
  },
  crossOriginEmbedderPolicy: false,
}));

app.use(express.json({ limit: '100kb' }));

// Berkas statis (tanpa sesi)
app.use('/uploads', express.static(cfg.UPLOAD_DIR, {
  maxAge: '7d', immutable: true, index: false, dotfiles: 'deny',
  setHeaders: (res) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Security-Policy', "default-src 'none'; sandbox");
  },
}));
app.use(express.static(cfg.PUBLIC_DIR, { index: false, maxAge: 0, etag: true }));

// Pembatas permintaan. Per-IP dibuat longgar karena banyak siswa berbagi satu WiFi sekolah;
// perlindungan utama tebak-kode adalah penguncian per-akun (lihat voter.js / admin.js).
const apiLimiter = rateLimit({ windowMs: 5 * 60 * 1000, limit: 4000, standardHeaders: true, legacyHeaders: false, validate: false });
const voterLoginLimiter = rateLimit({ windowMs: 5 * 60 * 1000, limit: 600, standardHeaders: true, legacyHeaders: false, validate: false, message: { error: 'Terlalu banyak percobaan masuk dari jaringan ini. Tunggu beberapa menit.' } });
const adminLoginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 40, standardHeaders: true, legacyHeaders: false, validate: false, message: { error: 'Terlalu banyak percobaan masuk admin. Tunggu beberapa menit.' } });

app.use('/api', apiLimiter, sessionMiddleware(), csrfProtect);
app.use('/api/auth/login', voterLoginLimiter);
app.use('/api/admin/login', adminLoginLimiter);
app.use('/api/public', publicRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api', voterRoutes);
app.use('/api', (req, res) => res.status(404).json({ error: 'Tidak ditemukan.' }));

// Halaman (SPA). Seluruh rute siswa dilayani index.html; rute admin dilayani admin.html.
const sendPage = (file) => (req, res) => { res.set('Cache-Control', 'no-cache'); res.sendFile(path.join(cfg.PUBLIC_DIR, file)); };
app.get(/^\/admin(\/.*)?$/, sendPage('admin.html'));
app.get(['/', '/panduan', '/kandidat', '/masuk', '/pilih', '/hasil'], sendPage('index.html'));
app.get(/^\/kandidat\/\d+$/, sendPage('index.html'));
app.use((req, res) => res.status(404).sendFile(path.join(cfg.PUBLIC_DIR, 'index.html')));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Permintaan tidak valid.' });
  console.error(err);
  res.status(500).json({ error: 'Terjadi kesalahan pada server.' });
});

async function ensureFirstAdmin() {
  if (db.prepare('SELECT COUNT(*) c FROM admins').get().c > 0) return;
  const username = (process.env.ADMIN_USERNAME || 'admin').toLowerCase();
  const fromEnv = process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.length >= 10;
  const password = fromEnv ? process.env.ADMIN_PASSWORD : generatePassword(16);
  db.prepare('INSERT INTO admins (username, name, role, pass_hash, must_change, created_at) VALUES (?,?,?,?,?,?)')
    .run(username, 'Administrator', 'superadmin', await hashSecret(password), fromEnv ? 0 : 1, Date.now());
  logActivity(null, { type: 'system' }, 'admin_bootstrap', `Superadmin pertama: ${username}`);
  console.log('\n==============================================================');
  console.log(' AKUN ADMIN PERTAMA DIBUAT');
  console.log(`   Username : ${username}`);
  if (fromEnv) console.log('   Kata sandi: (sesuai variabel ADMIN_PASSWORD)');
  else { console.log(`   Kata sandi: ${password}`); console.log('   Anda akan diminta menggantinya saat masuk pertama kali.'); }
  console.log('   Simpan informasi ini; kata sandi tidak akan ditampilkan lagi.');
  console.log('==============================================================\n');
}

async function start() {
  await ensureFirstAdmin();
  try { await createBackup(); } catch (e) { console.error('Backup awal gagal:', e.message); }
  setInterval(() => createBackup().catch((e) => console.error('Backup otomatis gagal:', e.message)), 6 * 60 * 60 * 1000).unref();
  const server = app.listen(cfg.PORT, cfg.HOST, () => {
    console.log(`IPM E-VOTING berjalan di http://localhost:${cfg.PORT}  (admin: /admin)`);
  });
  const shutdown = () => { server.close(() => { try { db.close(); } catch { /* abaikan */ } process.exit(0); }); setTimeout(() => process.exit(0), 5000).unref(); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) start();
module.exports = { app, start };
