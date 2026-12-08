'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
for (const d of [DATA_DIR, UPLOAD_DIR, BACKUP_DIR]) fs.mkdirSync(d, { recursive: true });

// Kunci rahasia (HMAC suara + tanda tangan sesi). Dibuat otomatis sekali dan disimpan di data/secret.key.
function loadSecret(name, envName) {
  if (process.env[envName] && process.env[envName].length >= 32) return process.env[envName];
  const file = path.join(DATA_DIR, name);
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const s = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(file, s, { mode: 0o600 });
  return s;
}

module.exports = {
  ROOT,
  DATA_DIR,
  UPLOAD_DIR,
  BACKUP_DIR,
  PUBLIC_DIR: path.join(ROOT, 'public'),
  PORT: parseInt(process.env.PORT || '3000', 10),
  HOST: process.env.HOST || '0.0.0.0',
  VOTE_SECRET: loadSecret('vote-secret.key', 'VOTE_SECRET'),
  SESSION_SECRET: loadSecret('session-secret.key', 'SESSION_SECRET'),
  TRUST_PROXY: process.env.TRUST_PROXY === '1',
  COOKIE_SECURE: process.env.COOKIE_SECURE || 'auto', // 'auto' | 'true' | 'false'
  VOTER_SESSION_MINUTES: 30,
  ADMIN_SESSION_MINUTES: 120,
  MAX_FAILED_VOTER: 5,
  VOTER_LOCK_MINUTES: 10,
  MAX_FAILED_ADMIN: 5,
  ADMIN_LOCK_MINUTES: 15,
  BACKUP_KEEP: 14,
};
