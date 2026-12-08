'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const { db } = require('../db');
const cfg = require('../config');
const { hashSecret, verifySecret, dummyVerify, generatePassword, csrfToken } = require('../security');
const { getElection, computeStatus, tallyResults, classParticipation, publicInfo } = require('../election');
const { logActivity, adminActor } = require('../logger');
const { imageUpload, saveImage, removeUpload } = require('../upload');
const { resultsXlsx, resultsPdf } = require('../exporter');
const adminData = require('./adminData');

const router = express.Router();

/* ------------------------------------------------------------ otentikasi admin */

function currentAdmin(req) {
  const id = req.session && req.session.admin && req.session.admin.id;
  if (!id) return null;
  const a = db.prepare('SELECT * FROM admins WHERE id = ?').get(id);
  return a && a.active ? a : null;
}

const adminOut = (a) => ({ id: a.id, username: a.username, name: a.name, role: a.role, must_change: !!a.must_change });

/** requireAdmin() = semua peran; requireAdmin('superadmin') = hanya superadmin. */
function requireAdmin(...roles) {
  return (req, res, next) => {
    const a = currentAdmin(req);
    if (!a) {
      if (req.session) delete req.session.admin;
      return res.status(401).json({ error: 'Silakan masuk sebagai admin.', code: 'unauthenticated' });
    }
    if (a.must_change && !req.path.startsWith('/change-password')) {
      return res.status(403).json({ error: 'Anda wajib mengganti kata sandi terlebih dahulu.', code: 'must_change' });
    }
    if (roles.length && !roles.includes(a.role)) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin untuk fitur ini.' });
    }
    req.admin = a;
    next();
  };
}

router.post('/login', async (req, res) => {
  const username = String((req.body && req.body.username) || '').trim().toLowerCase();
  const password = String((req.body && req.body.password) || '');
  if (!username || !password || username.length > 50 || password.length > 200) return res.status(400).json({ error: 'Isi username dan kata sandi.' });
  const a = db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
  const FAIL = 'Username atau kata sandi salah.';
  if (!a) { await dummyVerify(password, 16384); return res.status(401).json({ error: FAIL }); }
  const now = Date.now();
  if (a.locked_until > now) return res.status(429).json({ error: `Akun terkunci sementara. Coba lagi dalam ${Math.ceil((a.locked_until - now) / 60000)} menit.` });
  const ok = await verifySecret(password, a.pass_hash);
  if (!ok || !a.active) {
    const n = a.failed_attempts + 1;
    if (n >= cfg.MAX_FAILED_ADMIN) db.prepare('UPDATE admins SET failed_attempts=0, locked_until=? WHERE id=?').run(now + cfg.ADMIN_LOCK_MINUTES * 60000, a.id);
    else db.prepare('UPDATE admins SET failed_attempts=? WHERE id=?').run(n, a.id);
    logActivity(req, { type: 'admin', id: a.id, name: a.username }, 'admin_login_failed', '');
    return res.status(401).json({ error: FAIL });
  }
  db.prepare('UPDATE admins SET failed_attempts=0, locked_until=0, last_login=? WHERE id=?').run(now, a.id);
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Gagal membuat sesi.' });
    req.session.admin = { id: a.id };
    req.session.cookie.maxAge = cfg.ADMIN_SESSION_MINUTES * 60 * 1000;
    csrfToken(req);
    req.session.save(() => {
      logActivity(req, { type: 'admin', id: a.id, name: a.username }, 'admin_login', '');
      res.json({ ok: true, csrf: req.session.csrf, admin: adminOut(a) });
    });
  });
});

router.post('/logout', (req, res) => {
  const a = currentAdmin(req);
  if (a) logActivity(req, { type: 'admin', id: a.id, name: a.username }, 'admin_logout', '');
  req.session.destroy(() => { res.clearCookie('ipmvote.sid'); res.json({ ok: true }); });
});

router.get('/me', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const a = currentAdmin(req);
  if (!a) return res.json({ logged_in: false });
  res.json({ logged_in: true, admin: adminOut(a) });
});

router.post('/change-password', requireAdmin(), async (req, res) => {
  const { current, next: np } = req.body || {};
  if (typeof np !== 'string' || np.length < 10) return res.status(400).json({ error: 'Kata sandi baru minimal 10 karakter.' });
  if (!(await verifySecret(String(current || ''), req.admin.pass_hash))) return res.status(400).json({ error: 'Kata sandi saat ini salah.' });
  if (np === current) return res.status(400).json({ error: 'Kata sandi baru harus berbeda.' });
  db.prepare('UPDATE admins SET pass_hash=?, must_change=0 WHERE id=?').run(await hashSecret(np), req.admin.id);
  logActivity(req, adminActor(req), 'admin_change_password', '');
  res.json({ ok: true });
});

/* ------------------------------------------------------------ pemilih & kandidat */
router.use(requireAdmin(), adminData);

/* ------------------------------------------------------------ statistik */

router.get('/stats', requireAdmin(), (req, res) => {
  res.set('Cache-Control', 'no-store');
  const e = getElection();
  const t = tallyResults();
  res.json({
    info: publicInfo(),
    manual_state: e.manual_state,
    registered: t.registered, voted: t.voted, not_voted: t.not_voted, participation: t.participation,
    inactive: db.prepare('SELECT COUNT(*) c FROM voters WHERE active = 0 AND has_voted = 0').get().c,
    candidates: db.prepare('SELECT COUNT(*) c FROM candidates').get().c,
    classes: classParticipation(),
    consistency_ok: t.consistency_ok,
  });
});

/* ------------------------------------------------------------ pemilihan (superadmin) */

const SUPER = requireAdmin('superadmin');

router.get('/election', requireAdmin(), (req, res) => {
  const e = getElection();
  res.json({ ...e, status: computeStatus(e), logo_ipm_url: e.logo_ipm ? `/uploads/${e.logo_ipm}` : '', logo_school_url: e.logo_school ? `/uploads/${e.logo_school}` : '', server_time: Date.now() });
});

router.put('/election', SUPER, (req, res) => {
  const b = req.body || {};
  const str = (v, max) => String(v ?? '').trim().slice(0, max);
  const ts = (v) => (v === null || v === '' || v === undefined ? null : Number(v));
  const start = ts(b.start_at); const end = ts(b.end_at);
  if ((start !== null && !Number.isFinite(start)) || (end !== null && !Number.isFinite(end))) return res.status(400).json({ error: 'Format tanggal tidak valid.' });
  if (start !== null && end !== null && end <= start) return res.status(400).json({ error: 'Waktu penutupan harus setelah waktu pembukaan.' });
  let publicUrl = str(b.public_url, 200).replace(/\/+$/, '');
  if (publicUrl && !/^https?:\/\/[^\s]+$/i.test(publicUrl)) return res.status(400).json({ error: 'Alamat website harus diawali http:// atau https://' });
  const name = str(b.name, 150); const school = str(b.school_name, 150);
  if (!name || !school) return res.status(400).json({ error: 'Nama pemilihan dan nama sekolah wajib diisi.' });
  db.prepare(`UPDATE election SET name=?, period=?, school_name=?, ipm_name=?, description=?, start_at=?, end_at=?, public_url=?, updated_at=? WHERE id=1`)
    .run(name, str(b.period, 40), school, str(b.ipm_name, 150), str(b.description, 1000), start, end, publicUrl, Date.now());
  logActivity(req, adminActor(req), 'election_update', `Jadwal ${start ? new Date(start).toISOString() : '-'} s/d ${end ? new Date(end).toISOString() : '-'}`);
  res.json({ ok: true });
});

router.post('/election/open', SUPER, (req, res) => {
  const nCand = db.prepare('SELECT COUNT(*) c FROM candidates').get().c;
  const nVoters = db.prepare('SELECT COUNT(*) c FROM voters WHERE active = 1').get().c;
  if (nCand < 1) return res.status(400).json({ error: 'Tambahkan minimal satu pasangan calon sebelum membuka pemilihan.' });
  if (nVoters < 1) return res.status(400).json({ error: 'Tambahkan data pemilih sebelum membuka pemilihan.' });
  const now = Date.now();
  db.prepare("UPDATE election SET manual_state='open', results_published=0, opened_at=COALESCE(opened_at, ?), updated_at=? WHERE id=1").run(now, now);
  logActivity(req, adminActor(req), 'election_open', 'Dibuka manual');
  res.json({ ok: true });
});

router.post('/election/close', SUPER, (req, res) => {
  db.prepare("UPDATE election SET manual_state='closed', updated_at=? WHERE id=1").run(Date.now());
  logActivity(req, adminActor(req), 'election_close', 'Ditutup manual');
  res.json({ ok: true });
});

router.post('/election/auto', SUPER, (req, res) => {
  db.prepare("UPDATE election SET manual_state='auto', updated_at=? WHERE id=1").run(Date.now());
  logActivity(req, adminActor(req), 'election_auto', 'Kembali ke jadwal otomatis');
  res.json({ ok: true });
});

router.post('/election/publish', SUPER, (req, res) => {
  const publish = !!(req.body && req.body.publish);
  if (publish && computeStatus() !== 'closed') return res.status(400).json({ error: 'Hasil hanya dapat dipublikasikan setelah pemilihan ditutup.' });
  db.prepare('UPDATE election SET results_published=?, updated_at=? WHERE id=1').run(publish ? 1 : 0, Date.now());
  logActivity(req, adminActor(req), publish ? 'results_publish' : 'results_unpublish', '');
  res.json({ ok: true });
});

router.post('/election/logo/:which', SUPER, imageUpload('logo'), (req, res) => {
  const col = { ipm: 'logo_ipm', school: 'logo_school' }[req.params.which];
  if (!col) return res.status(400).json({ error: 'Jenis logo tidak valid.' });
  if (!req.file) return res.status(400).json({ error: 'Pilih berkas gambar logo.' });
  let name; try { name = saveImage(req.file.buffer); } catch (e) { return res.status(400).json({ error: e.message }); }
  const old = getElection()[col];
  db.prepare(`UPDATE election SET ${col}=?, updated_at=? WHERE id=1`).run(name, Date.now());
  removeUpload(old);
  logActivity(req, adminActor(req), 'logo_update', req.params.which);
  res.json({ ok: true, url: `/uploads/${name}` });
});

router.delete('/election/logo/:which', SUPER, (req, res) => {
  const col = { ipm: 'logo_ipm', school: 'logo_school' }[req.params.which];
  if (!col) return res.status(400).json({ error: 'Jenis logo tidak valid.' });
  const old = getElection()[col];
  db.prepare(`UPDATE election SET ${col}='', updated_at=? WHERE id=1`).run(Date.now());
  removeUpload(old);
  logActivity(req, adminActor(req), 'logo_remove', req.params.which);
  res.json({ ok: true });
});

/* ------------------------------------------------------------ hasil (superadmin) */

function resultsPayload() {
  const e = getElection();
  return { info: publicInfo(), status: computeStatus(e), published: !!e.results_published, tally: tallyResults(), classes: classParticipation() };
}

router.get('/results', SUPER, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(resultsPayload());
});

router.get('/results/export.xlsx', SUPER, async (req, res) => {
  logActivity(req, adminActor(req), 'results_export', 'xlsx');
  await resultsXlsx(res, resultsPayload());
});

router.get('/results/export.pdf', SUPER, (req, res) => {
  logActivity(req, adminActor(req), 'results_export', 'pdf');
  resultsPdf(res, resultsPayload());
});

/* ------------------------------------------------------------ QR Code */

function baseUrl(req) {
  const e = getElection();
  return (e.public_url || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
}
const QR_TARGETS = { login: '/masuk', vote: '/pilih' };

router.get('/qr/links', requireAdmin(), (req, res) => {
  const b = baseUrl(req);
  res.json({ base: b, configured: !!getElection().public_url, login: b + QR_TARGETS.login, vote: b + QR_TARGETS.vote });
});

router.get('/qr', requireAdmin(), async (req, res) => {
  const target = QR_TARGETS[req.query.type];
  if (!target) return res.status(400).json({ error: 'Jenis QR tidak valid.' });
  const size = Math.min(2000, Math.max(200, parseInt(req.query.size, 10) || 800));
  const png = await QRCode.toBuffer(baseUrl(req) + target, { type: 'png', width: size, margin: 3, errorCorrectionLevel: 'M', color: { dark: '#0b3d2e', light: '#ffffff' } });
  if (req.query.download) {
    logActivity(req, adminActor(req), 'qr_download', req.query.type);
    res.set('Content-Disposition', `attachment; filename="qr-ipm-evoting-${req.query.type}.png"`);
  }
  res.set('Content-Type', 'image/png');
  res.set('Cache-Control', 'no-store');
  res.send(png);
});

/* ------------------------------------------------------------ log & admin & backup (superadmin) */

router.get('/logs', SUPER, (req, res) => {
  const per = 50;
  const q = String(req.query.q || '').trim();
  const w = q ? 'WHERE action LIKE ? OR detail LIKE ? OR actor_name LIKE ?' : '';
  const args = q ? [`%${q}%`, `%${q}%`, `%${q}%`] : [];
  const total = db.prepare(`SELECT COUNT(*) c FROM activity_logs ${w}`).get(...args).c;
  const pages = Math.max(1, Math.ceil(total / per));
  const page = Math.min(pages, Math.max(1, parseInt(req.query.page, 10) || 1));
  const rows = db.prepare(`SELECT * FROM activity_logs ${w} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...args, per, (page - 1) * per);
  res.json({ rows, total, page, pages });
});

router.get('/admins', SUPER, (req, res) => {
  res.json(db.prepare('SELECT id, username, name, role, active, last_login, created_at FROM admins ORDER BY id').all());
});

router.post('/admins', SUPER, async (req, res) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  const name = String(req.body.name || '').trim().slice(0, 100);
  const role = req.body.role === 'superadmin' ? 'superadmin' : 'panitia';
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) return res.status(400).json({ error: 'Username 3-30 karakter (huruf kecil, angka, titik, strip, garis bawah).' });
  if (!name) return res.status(400).json({ error: 'Nama wajib diisi.' });
  if (db.prepare('SELECT 1 FROM admins WHERE username = ?').get(username)) return res.status(409).json({ error: 'Username sudah dipakai.' });
  const password = generatePassword(14);
  db.prepare('INSERT INTO admins (username, name, role, pass_hash, must_change, created_at) VALUES (?,?,?,?,1,?)')
    .run(username, name, role, await hashSecret(password), Date.now());
  logActivity(req, adminActor(req), 'admin_create', `${username} (${role})`);
  res.json({ ok: true, username, password });
});

router.put('/admins/:id', SUPER, async (req, res) => {
  const cur = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'Admin tidak ditemukan.' });
  const role = req.body.role === 'superadmin' ? 'superadmin' : req.body.role === 'panitia' ? 'panitia' : cur.role;
  const active = req.body.active === undefined ? cur.active : (req.body.active ? 1 : 0);
  const lastSuper = () => db.prepare("SELECT COUNT(*) c FROM admins WHERE role='superadmin' AND active=1 AND id != ?").get(cur.id).c === 0;
  if (cur.id === req.admin.id && (!active || role !== 'superadmin')) return res.status(400).json({ error: 'Anda tidak dapat menonaktifkan atau menurunkan peran akun Anda sendiri.' });
  if (cur.role === 'superadmin' && (!active || role !== 'superadmin') && lastSuper()) return res.status(400).json({ error: 'Harus ada minimal satu superadmin aktif.' });
  let password = null;
  if (req.body.reset_password) {
    password = generatePassword(14);
    db.prepare('UPDATE admins SET pass_hash=?, must_change=1, failed_attempts=0, locked_until=0 WHERE id=?').run(await hashSecret(password), cur.id);
  }
  db.prepare('UPDATE admins SET role=?, active=?, name=? WHERE id=?').run(role, active, String(req.body.name || cur.name).trim().slice(0, 100), cur.id);
  logActivity(req, adminActor(req), 'admin_update', `${cur.username}${password ? ' (reset sandi)' : ''}`);
  res.json({ ok: true, password });
});

async function createBackup() {
  const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const idFile = path.join(cfg.BACKUP_DIR, `identity-${ts}.db`);
  const balFile = path.join(cfg.BACKUP_DIR, `ballots-${ts}.db`);
  await db.backup(idFile);
  await db.backup(balFile, { attached: 'ballots' });
  // hapus backup lama
  const groups = fs.readdirSync(cfg.BACKUP_DIR).filter((f) => /^identity-\d{14}\.db$/.test(f)).sort();
  for (const old of groups.slice(0, Math.max(0, groups.length - cfg.BACKUP_KEEP))) {
    for (const p of ['identity', 'ballots']) { try { fs.unlinkSync(path.join(cfg.BACKUP_DIR, old.replace('identity', p))); } catch { /* abaikan */ } }
  }
  return ts;
}

router.post('/backups', SUPER, async (req, res) => {
  const ts = await createBackup();
  logActivity(req, adminActor(req), 'backup_create', ts);
  res.json({ ok: true, id: ts });
});

router.get('/backups', SUPER, (req, res) => {
  const files = fs.readdirSync(cfg.BACKUP_DIR).filter((f) => /^(identity|ballots)-\d{14}\.db$/.test(f)).sort().reverse();
  res.json(files.map((f) => ({ name: f, size: fs.statSync(path.join(cfg.BACKUP_DIR, f)).size })));
});

router.get('/backups/:name', SUPER, (req, res) => {
  if (!/^(identity|ballots)-\d{14}\.db$/.test(req.params.name)) return res.status(400).json({ error: 'Nama berkas tidak valid.' });
  const f = path.join(cfg.BACKUP_DIR, req.params.name);
  if (!fs.existsSync(f)) return res.status(404).json({ error: 'Backup tidak ditemukan.' });
  logActivity(req, adminActor(req), 'backup_download', req.params.name);
  res.download(f);
});

/** Pemeriksaan integritas: setiap suara harus memiliki tanda tangan (HMAC) yang cocok & jumlah suara = jumlah pemilih yang memilih. */
router.get('/integrity', SUPER, (req, res) => {
  const t = tallyResults();
  res.json({ ok: t.invalid_votes === 0 && t.consistency_ok, valid_votes: t.valid_votes, invalid_votes: t.invalid_votes, voted_flags: t.voted });
});

module.exports = { router, createBackup };
