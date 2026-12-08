'use strict';
const crypto = require('crypto');
const session = require('express-session');
const { promisify } = require('util');
const { db } = require('./db');
const cfg = require('./config');

const scrypt = promisify(crypto.scrypt);

/** Hash kata sandi / kode verifikasi (scrypt + salt acak). Tidak pernah disimpan sebagai teks biasa. */
async function hashSecret(plain, N = 16384) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(plain, salt, 32, { N, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${N}$${salt.toString('hex')}$${key.toString('hex')}`;
}

async function verifySecret(plain, stored) {
  try {
    const [, n, saltHex, keyHex] = String(stored).split('$');
    const key = await scrypt(String(plain), Buffer.from(saltHex, 'hex'), 32, {
      N: parseInt(n, 10), r: 8, p: 1, maxmem: 64 * 1024 * 1024,
    });
    const expected = Buffer.from(keyHex, 'hex');
    return key.length === expected.length && crypto.timingSafeEqual(key, expected);
  } catch {
    return false;
  }
}

// Hash palsu untuk menyamakan waktu respons saat NIS/username tidak ditemukan.
let dummyHash;
async function dummyVerify(plain, N) {
  if (!dummyHash) dummyHash = {};
  if (!dummyHash[N]) dummyHash[N] = await hashSecret('dummy-secret', N);
  await verifySecret(plain, dummyHash[N]);
}

/** Kode verifikasi acak tanpa karakter membingungkan (0/O, 1/I/L). */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function generateCode(len = 8) {
  let out = '';
  const bytes = crypto.randomBytes(len);
  for (let i = 0; i < len; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

function generatePassword(len = 16) {
  return crypto.randomBytes(len).toString('base64url').slice(0, len);
}

function voteMac(token, candidateId) {
  return crypto.createHmac('sha256', cfg.VOTE_SECRET).update(`${token}|${candidateId}`).digest('hex');
}

/** Penyimpanan sesi di SQLite agar sesi bertahan saat server restart. */
class SqliteStore extends session.Store {
  constructor() {
    super();
    this.get_ = db.prepare('SELECT sess FROM sessions WHERE sid = ? AND expires > ?');
    this.set_ = db.prepare('INSERT INTO sessions (sid, sess, expires) VALUES (?, ?, ?) ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expires = excluded.expires');
    this.del_ = db.prepare('DELETE FROM sessions WHERE sid = ?');
    this.gc_ = db.prepare('DELETE FROM sessions WHERE expires <= ?');
    setInterval(() => { try { this.gc_.run(Date.now()); } catch { /* abaikan */ } }, 10 * 60 * 1000).unref();
  }
  get(sid, cb) {
    try {
      const row = this.get_.get(sid, Date.now());
      cb(null, row ? JSON.parse(row.sess) : null);
    } catch (e) { cb(e); }
  }
  set(sid, sess, cb) {
    try {
      const exp = sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + 3600e3;
      this.set_.run(sid, JSON.stringify(sess), exp);
      cb && cb(null);
    } catch (e) { cb && cb(e); }
  }
  destroy(sid, cb) {
    try { this.del_.run(sid); cb && cb(null); } catch (e) { cb && cb(e); }
  }
  touch(sid, sess, cb) { this.set(sid, sess, cb); }
}

function sessionMiddleware() {
  return session({
    name: 'ipmvote.sid',
    secret: cfg.SESSION_SECRET,
    store: new SqliteStore(),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    proxy: cfg.TRUST_PROXY,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: cfg.COOKIE_SECURE === 'true' ? true : cfg.COOKIE_SECURE === 'false' ? false : 'auto',
      maxAge: cfg.ADMIN_SESSION_MINUTES * 60 * 1000,
    },
  });
}

/** Token CSRF terikat sesi; wajib dikirim pada header untuk semua permintaan non-GET. */
function csrfToken(req) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  return req.session.csrf;
}
function csrfProtect(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const sent = req.get('x-csrf-token') || '';
  const real = req.session && req.session.csrf;
  if (!real || sent.length !== real.length || !crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(real))) {
    return res.status(403).json({ error: 'Sesi keamanan tidak valid. Muat ulang halaman lalu coba lagi.' });
  }
  next();
}

module.exports = {
  hashSecret, verifySecret, dummyVerify, generateCode, generatePassword,
  voteMac, sessionMiddleware, csrfToken, csrfProtect,
};
