'use strict';
/** Manajemen pemilih & kandidat (untuk superadmin dan panitia). */
const express = require('express');
const ExcelJS = require('exceljs');
const { parse: parseCsv } = require('csv-parse/sync');
const { db } = require('../db');
const { hashSecret, generateCode } = require('../security');
const { imageUpload, sheetUpload, saveImage, removeUpload } = require('../upload');
const { logActivity, adminActor } = require('../logger');

const router = express.Router();

/* ------------------------------------------------------------------ PEMILIH */

const NIS_RE = /^[A-Za-z0-9._-]{3,30}$/;
const clean = (s, max) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max);

function validateVoter({ nis, name, kelas }) {
  nis = clean(nis, 30); name = clean(name, 100); kelas = clean(kelas, 30);
  if (!NIS_RE.test(nis)) return { error: 'NIS/ID pemilih harus 3-30 karakter (huruf, angka, titik, strip, garis bawah).' };
  if (name.length < 2) return { error: 'Nama lengkap wajib diisi.' };
  if (!kelas) return { error: 'Kelas wajib diisi.' };
  return { nis, name, kelas };
}

const voterRow = (v) => ({
  id: v.id, nis: v.nis, name: v.name, class: v.class, active: !!v.active,
  has_voted: !!v.has_voted, voted_at: v.voted_at,
  locked: v.locked_until > Date.now(),
});

router.get('/voters/classes', (req, res) => {
  res.json(db.prepare('SELECT DISTINCT class FROM voters ORDER BY class').all().map((r) => r.class));
});

router.get('/voters', (req, res) => {
  const where = []; const args = [];
  const q = clean(req.query.q, 60);
  if (q) { where.push('(nis LIKE ? OR name LIKE ?)'); args.push(`%${q}%`, `%${q}%`); }
  if (req.query.kelas) { where.push('class = ?'); args.push(String(req.query.kelas)); }
  const st = req.query.status;
  if (st === 'voted') where.push('has_voted = 1');
  else if (st === 'not_voted') where.push('has_voted = 0 AND active = 1');
  else if (st === 'inactive') where.push('active = 0');
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const per = Math.min(200, Math.max(10, parseInt(req.query.per_page, 10) || 50));
  const total = db.prepare(`SELECT COUNT(*) c FROM voters ${w}`).get(...args).c;
  const pages = Math.max(1, Math.ceil(total / per));
  const page = Math.min(pages, Math.max(1, parseInt(req.query.page, 10) || 1));
  const rows = db.prepare(`SELECT * FROM voters ${w} ORDER BY class, name LIMIT ? OFFSET ?`).all(...args, per, (page - 1) * per);
  res.json({ rows: rows.map(voterRow), total, page, pages });
});

router.post('/voters', async (req, res) => {
  const v = validateVoter({ nis: req.body.nis, name: req.body.name, kelas: req.body.class });
  if (v.error) return res.status(400).json({ error: v.error });
  if (db.prepare('SELECT 1 FROM voters WHERE nis = ?').get(v.nis)) return res.status(409).json({ error: 'NIS/ID pemilih sudah terdaftar.' });
  const code = generateCode();
  const now = Date.now();
  const info = db.prepare('INSERT INTO voters (nis, name, class, code_hash, created_at, updated_at) VALUES (?,?,?,?,?,?)')
    .run(v.nis, v.name, v.kelas, await hashSecret(code, 4096), now, now);
  logActivity(req, adminActor(req), 'voter_create', `NIS ${v.nis}`);
  res.json({ ok: true, voter: { id: info.lastInsertRowid, nis: v.nis, name: v.name, class: v.kelas }, code });
});

router.put('/voters/:id', (req, res) => {
  const cur = db.prepare('SELECT * FROM voters WHERE id = ?').get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'Pemilih tidak ditemukan.' });
  const v = validateVoter({ nis: req.body.nis ?? cur.nis, name: req.body.name ?? cur.name, kelas: req.body.class ?? cur.class });
  if (v.error) return res.status(400).json({ error: v.error });
  if (v.nis !== cur.nis && db.prepare('SELECT 1 FROM voters WHERE nis = ?').get(v.nis)) return res.status(409).json({ error: 'NIS/ID pemilih sudah dipakai.' });
  db.prepare('UPDATE voters SET nis=?, name=?, class=?, updated_at=? WHERE id=?').run(v.nis, v.name, v.kelas, Date.now(), cur.id);
  logActivity(req, adminActor(req), 'voter_update', `NIS ${cur.nis}`);
  res.json({ ok: true });
});

router.put('/voters/:id/active', (req, res) => {
  const cur = db.prepare('SELECT * FROM voters WHERE id = ?').get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'Pemilih tidak ditemukan.' });
  const active = req.body.active ? 1 : 0;
  db.prepare('UPDATE voters SET active=?, updated_at=? WHERE id=?').run(active, Date.now(), cur.id);
  logActivity(req, adminActor(req), active ? 'voter_activate' : 'voter_deactivate', `NIS ${cur.nis}`);
  res.json({ ok: true });
});

router.delete('/voters/:id', (req, res) => {
  const cur = db.prepare('SELECT * FROM voters WHERE id = ?').get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'Pemilih tidak ditemukan.' });
  if (cur.has_voted) return res.status(409).json({ error: 'Pemilih yang sudah memilih tidak dapat dihapus. Gunakan fitur nonaktifkan.' });
  db.prepare('DELETE FROM voters WHERE id = ?').run(cur.id);
  logActivity(req, adminActor(req), 'voter_delete', `NIS ${cur.nis}`);
  res.json({ ok: true });
});

/** Buat ulang kode verifikasi (satu pemilih, daftar id, atau seluruh kelas). Kode asli hanya ditampilkan sekali. */
router.post('/voters/reset-codes', async (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids.map(Number).filter(Number.isInteger) : [];
  let rows;
  if (ids.length) {
    rows = db.prepare(`SELECT id, nis, name, class FROM voters WHERE has_voted = 0 AND id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  } else if (req.body.kelas) {
    rows = db.prepare('SELECT id, nis, name, class FROM voters WHERE has_voted = 0 AND class = ?').all(String(req.body.kelas));
  } else {
    return res.status(400).json({ error: 'Pilih pemilih atau kelas.' });
  }
  const out = await issueCodes(rows);
  logActivity(req, adminActor(req), 'voter_reset_codes', `${out.length} pemilih`);
  res.json({ ok: true, credentials: out });
});

async function issueCodes(rows) {
  const out = [];
  const upd = db.prepare('UPDATE voters SET code_hash=?, failed_attempts=0, locked_until=0, updated_at=? WHERE id=?');
  for (let i = 0; i < rows.length; i += 32) {
    const chunk = rows.slice(i, i + 32);
    const codes = chunk.map(() => generateCode());
    const hashes = await Promise.all(codes.map((c) => hashSecret(c, 4096)));
    db.transaction(() => chunk.forEach((r, k) => upd.run(hashes[k], Date.now(), r.id)))();
    chunk.forEach((r, k) => out.push({ nis: r.nis, name: r.name, class: r.class, code: codes[k] }));
  }
  return out;
}

const HEADER_MAP = {
  nis: 'nis', id: 'nis', idpemilih: 'nis', nomorinduk: 'nis', nisn: 'nis', noinduk: 'nis',
  nama: 'name', namalengkap: 'name', name: 'name',
  kelas: 'class', class: 'class',
};

async function readRows(file) {
  const name = (file.originalname || '').toLowerCase();
  let rows;
  if (name.endsWith('.xlsx')) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(file.buffer);
    const ws = wb.worksheets[0];
    if (!ws) throw new Error('Berkas Excel kosong.');
    rows = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals = row.values.slice(1).map((c) => (c && typeof c === 'object' ? (c.text ?? c.result ?? '') : c));
      rows.push(vals);
    });
  } else if (name.endsWith('.csv') || name.endsWith('.txt')) {
    let text = file.buffer.toString('utf8').replace(/^﻿/, '');
    const first = text.split(/\r?\n/)[0] || '';
    const delimiter = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
    rows = parseCsv(text, { delimiter, relax_column_count: true, skip_empty_lines: true, trim: true });
  } else {
    throw new Error('Format berkas harus .xlsx atau .csv.');
  }
  return rows;
}

router.post('/voters/import', sheetUpload('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Pilih berkas Excel (.xlsx) atau CSV.' });
  let rows;
  try { rows = await readRows(req.file); } catch (e) { return res.status(400).json({ error: e.message || 'Berkas tidak dapat dibaca.' }); }
  if (!rows.length) return res.status(400).json({ error: 'Berkas tidak berisi data.' });
  if (rows.length > 5001) return res.status(400).json({ error: 'Maksimal 5000 baris per impor.' });

  // Deteksi baris judul (header).
  let idx = { nis: 0, name: 1, class: 2 };
  let start = 0;
  const head = rows[0].map((c) => String(c ?? '').toLowerCase().replace(/[^a-z]/g, ''));
  const mapped = {};
  head.forEach((h, i) => { if (HEADER_MAP[h] && mapped[HEADER_MAP[h]] === undefined) mapped[HEADER_MAP[h]] = i; });
  if (mapped.nis !== undefined && mapped.name !== undefined && mapped.class !== undefined) { idx = mapped; start = 1; }

  const seen = new Set();
  const existing = new Set(db.prepare('SELECT nis FROM voters').all().map((r) => r.nis));
  const toAdd = []; const errors = []; const skipped = [];
  for (let i = start; i < rows.length; i++) {
    const r = rows[i];
    const line = i + 1;
    if (!r || r.every((c) => c === '' || c == null)) continue;
    const v = validateVoter({ nis: r[idx.nis], name: r[idx.name], kelas: r[idx.class] });
    if (v.error) { errors.push({ line, error: v.error }); continue; }
    if (existing.has(v.nis)) { skipped.push({ line, nis: v.nis, reason: 'sudah terdaftar' }); continue; }
    if (seen.has(v.nis)) { skipped.push({ line, nis: v.nis, reason: 'ganda di dalam berkas' }); continue; }
    seen.add(v.nis);
    toAdd.push(v);
  }

  const credentials = [];
  const ins = db.prepare('INSERT INTO voters (nis, name, class, code_hash, created_at, updated_at) VALUES (?,?,?,?,?,?)');
  for (let i = 0; i < toAdd.length; i += 32) {
    const chunk = toAdd.slice(i, i + 32);
    const codes = chunk.map(() => generateCode());
    const hashes = await Promise.all(codes.map((c) => hashSecret(c, 4096)));
    const now = Date.now();
    db.transaction(() => chunk.forEach((v, k) => ins.run(v.nis, v.name, v.kelas, hashes[k], now, now)))();
    chunk.forEach((v, k) => credentials.push({ nis: v.nis, name: v.name, class: v.kelas, code: codes[k] }));
  }
  logActivity(req, adminActor(req), 'voter_import', `${credentials.length} ditambahkan, ${skipped.length} dilewati, ${errors.length} galat`);
  res.json({ ok: true, added: credentials.length, skipped, errors, credentials });
});

router.get('/voters/template.csv', (req, res) => {
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="template-pemilih.csv"');
  res.send('﻿nis,nama,kelas\r\n2026001,Contoh Siswa Satu,7A\r\n2026002,Contoh Siswa Dua,7B\r\n');
});

router.get('/voters/export.xlsx', async (req, res) => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Pemilih');
  ws.columns = [
    { header: 'NIS/ID', key: 'nis', width: 16 }, { header: 'Nama', key: 'name', width: 34 },
    { header: 'Kelas', key: 'class', width: 10 }, { header: 'Status Akun', key: 'active', width: 14 },
    { header: 'Status Memilih', key: 'voted', width: 16 },
  ];
  ws.getRow(1).font = { bold: true };
  for (const v of db.prepare('SELECT * FROM voters ORDER BY class, name').all()) {
    ws.addRow({ nis: v.nis, name: v.name, class: v.class, active: v.active ? 'Aktif' : 'Nonaktif', voted: v.has_voted ? 'Sudah memilih' : 'Belum memilih' });
  }
  logActivity(req, adminActor(req), 'voter_export', 'Ekspor daftar pemilih');
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', 'attachment; filename="daftar-pemilih.xlsx"');
  await wb.xlsx.write(res);
  res.end();
});

/* ------------------------------------------------------------------ KANDIDAT */

const votesCast = () => db.prepare('SELECT COUNT(*) c FROM ballots.votes').get().c;
const LOCKED_MSG = 'Data kandidat dikunci karena sudah ada suara masuk.';

function candidateBody(b) {
  const out = {
    number: parseInt(b.number, 10),
    ketua_name: clean(b.ketua_name, 100), ketua_class: clean(b.ketua_class, 30), ketua_bio: String(b.ketua_bio || '').trim().slice(0, 2000),
    wakil_name: clean(b.wakil_name, 100), wakil_class: clean(b.wakil_class, 30), wakil_bio: String(b.wakil_bio || '').trim().slice(0, 2000),
    vision: String(b.vision || '').trim().slice(0, 3000),
    mission: String(b.mission || '').trim().slice(0, 5000),
    programs: String(b.programs || '').trim().slice(0, 5000),
    extra_info: String(b.extra_info || '').trim().slice(0, 3000),
  };
  if (!Number.isInteger(out.number) || out.number < 1 || out.number > 99) return { error: 'Nomor urut harus angka 1-99.' };
  if (!out.ketua_name || !out.wakil_name) return { error: 'Nama calon Ketua dan Wakil Ketua wajib diisi.' };
  return out;
}

router.get('/candidates', (req, res) => {
  const q = clean(req.query.q, 60);
  const rows = q
    ? db.prepare('SELECT * FROM candidates WHERE ketua_name LIKE ? OR wakil_name LIKE ? OR CAST(number AS TEXT) = ? ORDER BY number').all(`%${q}%`, `%${q}%`, q)
    : db.prepare('SELECT * FROM candidates ORDER BY number').all();
  res.json({ locked: votesCast() > 0, rows: rows.map((c) => ({ ...c, photo_url: c.photo ? `/uploads/${c.photo}` : '' })) });
});

router.post('/candidates', imageUpload('photo'), (req, res) => {
  if (votesCast() > 0) return res.status(409).json({ error: LOCKED_MSG });
  const b = candidateBody(req.body || {});
  if (b.error) return res.status(400).json({ error: b.error });
  if (db.prepare('SELECT 1 FROM candidates WHERE number = ?').get(b.number)) return res.status(409).json({ error: `Nomor urut ${b.number} sudah dipakai.` });
  let photo = '';
  if (req.file) { try { photo = saveImage(req.file.buffer); } catch (e) { return res.status(400).json({ error: e.message }); } }
  const now = Date.now();
  const info = db.prepare(`INSERT INTO candidates (number, ketua_name, ketua_class, ketua_bio, wakil_name, wakil_class, wakil_bio, vision, mission, programs, extra_info, photo, created_at, updated_at)
    VALUES (@number,@ketua_name,@ketua_class,@ketua_bio,@wakil_name,@wakil_class,@wakil_bio,@vision,@mission,@programs,@extra_info,@photo,@now,@now)`)
    .run({ ...b, photo, now });
  logActivity(req, adminActor(req), 'candidate_create', `No. ${b.number}: ${b.ketua_name} & ${b.wakil_name}`);
  res.json({ ok: true, id: info.lastInsertRowid });
});

router.put('/candidates/:id', imageUpload('photo'), (req, res) => {
  if (votesCast() > 0) return res.status(409).json({ error: LOCKED_MSG });
  const cur = db.prepare('SELECT * FROM candidates WHERE id = ?').get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'Kandidat tidak ditemukan.' });
  const b = candidateBody(req.body || {});
  if (b.error) return res.status(400).json({ error: b.error });
  if (db.prepare('SELECT 1 FROM candidates WHERE number = ? AND id != ?').get(b.number, cur.id)) return res.status(409).json({ error: `Nomor urut ${b.number} sudah dipakai.` });
  let photo = cur.photo;
  if (req.file) {
    try { photo = saveImage(req.file.buffer); } catch (e) { return res.status(400).json({ error: e.message }); }
  } else if (req.body.remove_photo === '1') photo = '';
  db.prepare(`UPDATE candidates SET number=@number, ketua_name=@ketua_name, ketua_class=@ketua_class, ketua_bio=@ketua_bio,
    wakil_name=@wakil_name, wakil_class=@wakil_class, wakil_bio=@wakil_bio, vision=@vision, mission=@mission,
    programs=@programs, extra_info=@extra_info, photo=@photo, updated_at=@now WHERE id=@id`)
    .run({ ...b, photo, now: Date.now(), id: cur.id });
  if (photo !== cur.photo) removeUpload(cur.photo);
  logActivity(req, adminActor(req), 'candidate_update', `No. ${b.number}`);
  res.json({ ok: true });
});

router.delete('/candidates/:id', (req, res) => {
  if (votesCast() > 0) return res.status(409).json({ error: LOCKED_MSG });
  const cur = db.prepare('SELECT * FROM candidates WHERE id = ?').get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'Kandidat tidak ditemukan.' });
  db.prepare('DELETE FROM candidates WHERE id = ?').run(cur.id);
  removeUpload(cur.photo);
  logActivity(req, adminActor(req), 'candidate_delete', `No. ${cur.number}: ${cur.ketua_name} & ${cur.wakil_name}`);
  res.json({ ok: true });
});

module.exports = router;
