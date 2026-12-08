'use strict';
const express = require('express');
const { db } = require('../db');
const { publicInfo, computeStatus, getElection, tallyResults } = require('../election');

const router = express.Router();

function candidateOut(c) {
  return {
    id: c.id,
    number: c.number,
    ketua_name: c.ketua_name,
    ketua_class: c.ketua_class,
    ketua_bio: c.ketua_bio,
    wakil_name: c.wakil_name,
    wakil_class: c.wakil_class,
    wakil_bio: c.wakil_bio,
    vision: c.vision,
    mission: c.mission,
    programs: c.programs,
    extra_info: c.extra_info,
    photo: c.photo ? `/uploads/${c.photo}` : '',
  };
}

router.get('/info', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(publicInfo());
});

router.get('/candidates', (req, res) => {
  const rows = db.prepare('SELECT * FROM candidates ORDER BY number').all();
  res.set('Cache-Control', 'no-store');
  res.json(rows.map(candidateOut));
});

router.get('/candidates/:id', (req, res) => {
  const c = db.prepare('SELECT * FROM candidates WHERE id = ?').get(parseInt(req.params.id, 10) || 0);
  if (!c) return res.status(404).json({ error: 'Kandidat tidak ditemukan.' });
  res.set('Cache-Control', 'no-store');
  res.json(candidateOut(c));
});

/** Hasil publik: hanya setelah pemilihan DITUTUP dan admin MENGIZINKAN publikasi. */
router.get('/results', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const e = getElection();
  const status = computeStatus(e);
  if (status !== 'closed') {
    return res.status(403).json({ error: 'Hasil pemilihan baru dapat dilihat setelah pemilihan ditutup.', status });
  }
  if (!e.results_published) {
    return res.status(403).json({ error: 'Hasil pemilihan belum dipublikasikan oleh panitia.', status });
  }
  const r = tallyResults();
  res.json({ ...r, info: publicInfo() });
});

module.exports = router;
