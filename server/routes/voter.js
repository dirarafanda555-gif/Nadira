'use strict';
const express = require('express');
const crypto = require('crypto');
const { db } = require('../db');
const cfg = require('../config');
const { verifySecret, dummyVerify, voteMac, csrfToken } = require('../security');
const { computeStatus, getElection } = require('../election');
const { logActivity } = require('../logger');

const router = express.Router();

const GENERIC_FAIL = 'NIS atau kode verifikasi tidak valid, atau akun tidak aktif.';

router.get('/csrf', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ token: csrfToken(req) });
});

function loadVoter(req) {
  const id = req.session && req.session.voter && req.session.voter.id;
  if (!id) return null;
  const v = db.prepare('SELECT id, nis, name, class, active, has_voted FROM voters WHERE id = ?').get(id);
  if (!v || (!v.active && !v.has_voted)) return null;
  return v;
}

function requireVoter(req, res, next) {
  const v = loadVoter(req);
  if (!v) {
    if (req.session) delete req.session.voter;
    return res.status(401).json({ error: 'Silakan masuk terlebih dahulu.' });
  }
  req.voter = v;
  next();
}

router.post('/auth/login', async (req, res) => {
  const nis = String((req.body && req.body.nis) || '').trim();
  const code = String((req.body && req.body.code) || '').trim().toUpperCase();
  if (!nis || !code || nis.length > 30 || code.length > 64) {
    return res.status(400).json({ error: 'Isi NIS/ID pemilih dan kode verifikasi.' });
  }
  const v = db.prepare('SELECT * FROM voters WHERE nis = ?').get(nis);
  if (!v) {
    await dummyVerify(code, 4096);
    return res.status(401).json({ error: GENERIC_FAIL });
  }
  const now = Date.now();
  if (v.locked_until > now) {
    const mins = Math.ceil((v.locked_until - now) / 60000);
    return res.status(429).json({ error: `Terlalu banyak percobaan salah. Coba lagi dalam ${mins} menit atau minta kode baru ke panitia.` });
  }
  const ok = await verifySecret(code, v.code_hash);
  if (!ok) {
    const attempts = v.failed_attempts + 1;
    if (attempts >= cfg.MAX_FAILED_VOTER) {
      db.prepare('UPDATE voters SET failed_attempts = 0, locked_until = ? WHERE id = ?')
        .run(now + cfg.VOTER_LOCK_MINUTES * 60000, v.id);
      logActivity(req, { type: 'voter', id: v.id, name: v.nis }, 'voter_locked', 'Akun terkunci sementara (kode salah berulang)');
    } else {
      db.prepare('UPDATE voters SET failed_attempts = ? WHERE id = ?').run(attempts, v.id);
    }
    return res.status(401).json({ error: GENERIC_FAIL });
  }
  if (!v.active && !v.has_voted) return res.status(401).json({ error: GENERIC_FAIL });

  db.prepare('UPDATE voters SET failed_attempts = 0, locked_until = 0 WHERE id = ?').run(v.id);
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Gagal membuat sesi.' });
    req.session.voter = { id: v.id, confirmed: false };
    req.session.cookie.maxAge = cfg.VOTER_SESSION_MINUTES * 60 * 1000;
    csrfToken(req);
    req.session.save(() => {
      res.json({
        ok: true,
        csrf: req.session.csrf,
        voter: { nis: v.nis, name: v.name, class: v.class, has_voted: !!v.has_voted },
      });
    });
  });
});

router.get('/auth/me', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const v = loadVoter(req);
  if (!v) return res.json({ logged_in: false });
  res.json({
    logged_in: true,
    confirmed: !!req.session.voter.confirmed,
    voter: { nis: v.nis, name: v.name, class: v.class, has_voted: !!v.has_voted },
  });
});

router.post('/auth/confirm', requireVoter, (req, res) => {
  req.session.voter.confirmed = true;
  res.json({ ok: true });
});

router.post('/auth/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('ipmvote.sid');
    res.json({ ok: true });
  });
});

class VoteError extends Error {
  constructor(code, status, message) { super(message); this.code = code; this.status = status; }
}

/**
 * Penyimpanan suara ATOMIK dalam satu transaksi (BEGIN IMMEDIATE):
 *  1) tandai pemilih "sudah memilih" HANYA jika masih belum memilih  -> mencegah suara ganda / klik berulang / permintaan bersamaan
 *  2) masukkan suara ke ballots.votes tanpa referensi ke pemilih
 * Jika salah satu gagal, keduanya dibatalkan.
 */
const castVote = db.transaction((voterId, candidateId) => {
  if (computeStatus(getElection()) !== 'open') throw new VoteError('not_open', 403, 'Pemilihan sedang tidak dibuka.');
  const cand = db.prepare('SELECT id FROM candidates WHERE id = ?').get(candidateId);
  if (!cand) throw new VoteError('bad_candidate', 400, 'Pasangan calon tidak valid.');
  const now = Date.now();
  const upd = db.prepare('UPDATE voters SET has_voted = 1, voted_at = ?, updated_at = ? WHERE id = ? AND has_voted = 0 AND active = 1')
    .run(now, now, voterId);
  if (upd.changes !== 1) {
    const v = db.prepare('SELECT has_voted FROM voters WHERE id = ?').get(voterId);
    if (v && v.has_voted) throw new VoteError('already_voted', 409, 'Anda sudah menggunakan hak pilih.');
    throw new VoteError('inactive', 403, 'Akun Anda tidak aktif.');
  }
  const token = crypto.randomBytes(16).toString('hex');
  db.prepare('INSERT INTO ballots.votes (token, candidate_id, mac) VALUES (?, ?, ?)')
    .run(token, candidateId, voteMac(token, candidateId));
});

router.post('/vote', requireVoter, (req, res) => {
  if (!req.session.voter.confirmed) {
    return res.status(403).json({ error: 'Konfirmasi identitas Anda terlebih dahulu.', code: 'not_confirmed' });
  }
  const candidateId = Number.isInteger(req.body && req.body.candidate_id) ? req.body.candidate_id : parseInt(req.body && req.body.candidate_id, 10);
  if (!Number.isInteger(candidateId)) return res.status(400).json({ error: 'Pasangan calon tidak valid.' });
  try {
    castVote.immediate(req.voter.id, candidateId);
  } catch (e) {
    if (e instanceof VoteError) return res.status(e.status).json({ error: e.message, code: e.code });
    console.error('Gagal menyimpan suara:', e);
    return res.status(500).json({ error: 'Terjadi kesalahan saat menyimpan suara. Suara Anda belum tercatat, silakan coba lagi.' });
  }
  logActivity(req, { type: 'voter', id: req.voter.id, name: req.voter.nis }, 'vote_cast', 'Hak pilih digunakan'); // tanpa pilihan
  res.json({ ok: true });
});

module.exports = router;
