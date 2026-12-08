'use strict';
/**
 * Mengisi data CONTOH untuk uji coba (kandidat, siswa, jadwal). JANGAN dipakai untuk pemilihan sungguhan.
 * Jalankan: npm run seed:demo   (server boleh dalam keadaan mati)
 * Keluaran: data/demo-kartu-pemilih.csv berisi NIS + kode verifikasi contoh.
 */
const fs = require('fs');
const path = require('path');
const cfg = require('../server/config');
const { db } = require('../server/db');
const { hashSecret, generateCode } = require('../server/security');

(async () => {
  if (db.prepare('SELECT COUNT(*) c FROM ballots.votes').get().c > 0) { console.error('Sudah ada suara. Seed dibatalkan.'); process.exit(1); }
  const now = Date.now();
  const cands = [
    [1, 'Ahmad Fauzi', '9A', 'Siti Aisyah', '8B', 'Menjadikan IPM wadah pelajar yang berprestasi, berakhlak, dan peduli.', 'Menghidupkan kajian rutin dan kegiatan keislaman\nMeningkatkan kerja sama antar kelas\nMengadakan lomba dan pelatihan kepemimpinan', 'Kajian Jumat Pagi\nIPM Peduli Lingkungan\nPelatihan Public Speaking'],
    [2, 'Budi Santoso', '9B', 'Dewi Lestari', '8A', 'IPM yang kreatif, inklusif, dan melek teknologi.', 'Membuat media informasi digital IPM\nMembuka ruang aspirasi seluruh siswa\nMenggelar kompetisi kreatif tiap semester', 'Majalah Dinding Digital\nKotak Aspirasi Online\nFestival Kreasi Pelajar'],
    [3, 'Citra Ramadhani', '9C', 'Eko Prasetyo', '8C', 'Mewujudkan IPM yang solid, aktif berdakwah, dan berdampak bagi masyarakat.', 'Memperkuat kaderisasi\nMengadakan bakti sosial rutin\nMenjalin kemitraan dengan ortom Muhammadiyah', 'Darul Arqam Pelajar\nBakti Sosial Bulanan\nIPM Mengajar'],
  ];
  const insC = db.prepare(`INSERT OR IGNORE INTO candidates (number, ketua_name, ketua_class, wakil_name, wakil_class, vision, mission, programs, ketua_bio, wakil_bio, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const c of cands) insC.run(c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7], 'Aktif di organisasi sekolah dan kegiatan keagamaan.', 'Berpengalaman sebagai pengurus kegiatan kelas.', now, now);

  const names = ['Aulia', 'Bagas', 'Citra', 'Dimas', 'Eka', 'Farhan', 'Gita', 'Hana', 'Ilham', 'Jihan', 'Kevin', 'Laila', 'Mira', 'Naufal', 'Oktavia'];
  const classes = ['7A', '7B', '8A', '8B', '9A'];
  const rows = [['nis', 'nama', 'kelas', 'kode_verifikasi']];
  const ins = db.prepare('INSERT OR IGNORE INTO voters (nis, name, class, code_hash, created_at, updated_at) VALUES (?,?,?,?,?,?)');
  let n = 0;
  for (const kelas of classes) {
    for (let i = 0; i < names.length; i++) {
      const nis = `26${kelas.replace(/\D/g, '')}${kelas.slice(-1).charCodeAt(0) - 64}${String(i + 1).padStart(2, '0')}`;
      const code = generateCode();
      const r = ins.run(nis, `${names[i]} ${kelas}`, kelas, await hashSecret(code, 4096), now, now);
      if (r.changes) { rows.push([nis, `${names[i]} ${kelas}`, kelas, code]); n++; }
    }
  }
  const start = now + 2 * 60 * 1000; const end = now + 3 * 24 * 3600 * 1000;
  db.prepare("UPDATE election SET school_name='SMP Muhammadiyah Contoh', ipm_name='PR IPM SMP Muhammadiyah Contoh', start_at=?, end_at=?, updated_at=? WHERE id=1").run(start, end, now);
  const file = path.join(cfg.DATA_DIR, 'demo-kartu-pemilih.csv');
  fs.writeFileSync(file, rows.map((r) => r.join(',')).join('\n'), { mode: 0o600 });
  console.log(`Data contoh dibuat: ${cands.length} pasangan calon, ${n} siswa.`);
  console.log(`Kode verifikasi contoh: ${file}`);
  console.log('Pemilihan dijadwalkan dibuka 2 menit dari sekarang (atur di Dashboard Admin > Pemilihan).');
})();
