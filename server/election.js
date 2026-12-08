'use strict';
const { db } = require('./db');
const { voteMac } = require('./security');

function getElection() {
  return db.prepare('SELECT * FROM election WHERE id = 1').get();
}

/** Status dihitung di SERVER (bukan di browser) pada setiap permintaan. */
function computeStatus(e = getElection(), now = Date.now()) {
  if (e.manual_state === 'closed') return 'closed';
  if (e.manual_state === 'open') return 'open';
  if (!e.start_at || !e.end_at) return 'not_open';
  if (now < e.start_at) return 'not_open';
  if (now >= e.end_at) return 'closed';
  return 'open';
}

function publicInfo() {
  const e = getElection();
  const now = Date.now();
  return {
    name: e.name,
    period: e.period,
    school_name: e.school_name,
    ipm_name: e.ipm_name,
    description: e.description,
    start_at: e.start_at,
    end_at: e.end_at,
    status: computeStatus(e, now),
    results_published: !!e.results_published,
    logo_ipm: e.logo_ipm ? `/uploads/${e.logo_ipm}` : '',
    logo_school: e.logo_school ? `/uploads/${e.logo_school}` : '',
    server_time: now,
  };
}

/** Hitung hasil dari database suara. Suara dengan tanda tangan (HMAC) tidak cocok dihitung "tidak sah". */
function tallyResults() {
  const candidates = db.prepare('SELECT * FROM candidates ORDER BY number').all();
  const counts = new Map(candidates.map((c) => [c.id, 0]));
  let invalid = 0;
  for (const v of db.prepare('SELECT token, candidate_id, mac FROM ballots.votes').iterate()) {
    if (counts.has(v.candidate_id) && voteMac(v.token, v.candidate_id) === v.mac) {
      counts.set(v.candidate_id, counts.get(v.candidate_id) + 1);
    } else {
      invalid++;
    }
  }
  const valid = [...counts.values()].reduce((a, b) => a + b, 0);
  const row = db.prepare(`SELECT
      SUM(CASE WHEN active = 1 OR has_voted = 1 THEN 1 ELSE 0 END) AS registered,
      SUM(has_voted) AS voted
    FROM voters`).get();
  const registered = row.registered || 0;
  const voted = row.voted || 0;
  const top = Math.max(0, ...counts.values());
  const leaders = valid > 0 ? candidates.filter((c) => counts.get(c.id) === top).map((c) => c.id) : [];
  return {
    registered,
    voted,
    not_voted: Math.max(0, registered - voted),
    valid_votes: valid,
    invalid_votes: invalid,
    participation: registered ? round2((voted / registered) * 100) : 0,
    candidates: candidates.map((c) => ({
      id: c.id,
      number: c.number,
      ketua_name: c.ketua_name,
      wakil_name: c.wakil_name,
      photo: c.photo ? `/uploads/${c.photo}` : '',
      votes: counts.get(c.id),
      percentage: valid ? round2((counts.get(c.id) / valid) * 100) : 0, // (suara kandidat / total suara sah) x 100%
      leading: leaders.includes(c.id),
    })),
    tie: leaders.length > 1,
    consistency_ok: voted === valid + invalid, // jumlah tanda "sudah memilih" harus sama dengan jumlah suara
  };
}

function classParticipation() {
  return db.prepare(`SELECT class AS kelas,
      SUM(CASE WHEN active = 1 OR has_voted = 1 THEN 1 ELSE 0 END) AS total,
      SUM(has_voted) AS voted
    FROM voters GROUP BY class ORDER BY class`).all();
}

function round2(n) { return Math.round(n * 100) / 100; }

module.exports = { getElection, computeStatus, publicInfo, tallyResults, classParticipation };
