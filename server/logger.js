'use strict';
const { db } = require('./db');

const ins = db.prepare('INSERT INTO activity_logs (ts, actor_type, actor_id, actor_name, action, detail, ip) VALUES (?,?,?,?,?,?,?)');

/** Catat aktivitas. Log tidak pernah berisi pilihan kandidat seorang pemilih. */
function logActivity(req, actor, action, detail = '') {
  try {
    ins.run(
      Date.now(),
      actor ? actor.type : 'system',
      actor ? actor.id || null : null,
      actor ? actor.name || null : null,
      action,
      String(detail).slice(0, 500),
      req ? req.ip : null
    );
  } catch (e) {
    console.error('Gagal mencatat log:', e.message);
  }
}

const adminActor = (req) => ({ type: 'admin', id: req.admin.id, name: req.admin.username });

module.exports = { logActivity, adminActor };
