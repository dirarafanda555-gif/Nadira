'use strict';
/**
 * HAPUS SEMUA data pemilihan (suara, pemilih, kandidat, log) untuk memulai dari nol setelah uji coba.
 * Akun admin dan pengaturan sekolah dipertahankan. Buat backup otomatis terlebih dulu.
 * Jalankan dengan server MATI:  node scripts/reset-election.js --yes
 */
const fs = require('fs');
const path = require('path');
const cfg = require('../server/config');

if (!process.argv.includes('--yes')) {
  console.log('Perintah ini menghapus SELURUH suara, pemilih, dan kandidat.\nJalankan ulang dengan:  node scripts/reset-election.js --yes');
  process.exit(1);
}
const { db, identityFile, ballotsFile } = require('../server/db');
const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
db.exec('PRAGMA wal_checkpoint');
fs.copyFileSync(identityFile, path.join(cfg.BACKUP_DIR, `identity-sebelum-reset-${ts}.bak`));
fs.copyFileSync(ballotsFile, path.join(cfg.BACKUP_DIR, `ballots-sebelum-reset-${ts}.bak`));
db.exec('DROP TRIGGER IF EXISTS ballots.votes_no_delete');
db.exec('DELETE FROM ballots.votes');
db.exec(`CREATE TRIGGER IF NOT EXISTS ballots.votes_no_delete BEFORE DELETE ON votes BEGIN SELECT RAISE(ABORT, 'Suara tidak dapat dihapus'); END;`);
db.exec('DELETE FROM voters; DELETE FROM candidates; DELETE FROM sessions;');
db.exec("UPDATE election SET manual_state='auto', results_published=0, opened_at=NULL, start_at=NULL, end_at=NULL, updated_at=0 WHERE id=1");
for (const f of fs.readdirSync(cfg.UPLOAD_DIR)) { if (/^[a-f0-9]+\.(jpg|png|webp)$/.test(f)) fs.unlinkSync(path.join(cfg.UPLOAD_DIR, f)); }
db.exec("UPDATE election SET logo_ipm='', logo_school='' WHERE id=1");
console.log('Selesai. Data pemilihan dikosongkan (backup disimpan di data/backups).');
