'use strict';
/**
 * Uji menyeluruh (end-to-end) terhadap server sungguhan dengan database sementara.
 * Jalankan: npm test
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');

const PORT = 3200 + Math.floor(Math.random() * 500);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'ipm-e2e-'));
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_PW = 'Sandi-Admin-Uji-123';

let pass = 0; let fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ok   ${name}`); } else { fail++; console.log(`  GAGAL ${name} ${extra}`); }
}

class Client {
  constructor() { this.cookie = ''; this.csrf = ''; }
  async req(method, url, body, opts = {}) {
    const headers = { Cookie: this.cookie };
    if (this.csrf && !opts.noCsrf) headers['x-csrf-token'] = this.csrf;
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(BASE + url, { method, headers, body: payload, redirect: 'manual' });
    const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of sc) { const kv = c.split(';')[0]; if (kv.startsWith('ipmvote.sid=')) this.cookie = kv; }
    const ct = res.headers.get('content-type') || '';
    let data;
    if (ct.includes('json')) data = await res.json(); else data = Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers };
  }
  get(u) { return this.req('GET', u); }
  post(u, b) { return this.req('POST', u, b === undefined ? {} : b); }
  put(u, b) { return this.req('PUT', u, b); }
  del(u) { return this.req('DELETE', u); }
  async init() { const r = await this.get('/api/csrf'); this.csrf = r.data.token; }
}

// PNG 1x1 valid
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function main() {
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, ADMIN_PASSWORD: ADMIN_PW, HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr.on('data', (d) => process.stderr.write(d));
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/api/public/info'); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }

  try {
    console.log('\n[Admin & keamanan dasar]');
    const admin = new Client(); await admin.init();
    let r = await admin.req('POST', '/api/admin/login', { username: 'admin', password: ADMIN_PW }, { noCsrf: true });
    check('login tanpa token CSRF ditolak', r.status === 403);
    r = await admin.post('/api/admin/login', { username: 'admin', password: 'salah' });
    check('login admin sandi salah ditolak', r.status === 401);
    r = await admin.post('/api/admin/login', { username: 'admin', password: ADMIN_PW });
    check('login admin berhasil', r.status === 200 && r.data.admin.role === 'superadmin');
    admin.csrf = r.data.csrf;
    r = await new Client().get('/api/admin/stats');
    check('API admin tanpa login ditolak (401)', r.status === 401);

    console.log('\n[Kandidat & pemilih]');
    for (const [n, k, w] of [[1, 'Ahmad Fauzi', 'Siti Aisyah'], [2, 'Budi Santoso', 'Dewi Lestari'], [3, 'Citra Ramadhani', 'Eko Prasetyo']]) {
      const fd = new FormData();
      Object.entries({ number: n, ketua_name: k, wakil_name: w, vision: 'Visi uji', mission: 'Misi 1\nMisi 2', programs: 'Program 1' }).forEach(([a, b]) => fd.append(a, String(b)));
      fd.append('photo', new Blob([PNG], { type: 'image/png' }), 'foto.png');
      r = await admin.req('POST', '/api/admin/candidates', fd);
      check(`tambah kandidat ${n} (+foto)`, r.status === 200, JSON.stringify(r.data));
    }
    const fdBad = new FormData();
    Object.entries({ number: '9', ketua_name: 'X', wakil_name: 'Y' }).forEach(([a, b]) => fdBad.append(a, b));
    fdBad.append('photo', new Blob([Buffer.from('<?php echo 1;')], { type: 'image/png' }), 'x.png');
    r = await admin.req('POST', '/api/admin/candidates', fdBad);
    check('berkas palsu (bukan gambar) ditolak', r.status === 400);
    const dup = new FormData(); Object.entries({ number: '1', ketua_name: 'A', wakil_name: 'B' }).forEach(([a, b]) => dup.append(a, b));
    r = await admin.req('POST', '/api/admin/candidates', dup);
    check('nomor urut ganda ditolak', r.status === 409);

    let csv = 'nis;nama;kelas\r\n';
    for (let i = 1; i <= 30; i++) csv += `${1000 + i};Siswa Uji ${i};${i <= 15 ? '7A' : '8B'}\r\n`;
    csv += '1001;Duplikat;7A\r\nXX;Nama;7A\r\n';
    const imp = new FormData(); imp.append('file', new Blob([csv], { type: 'text/csv' }), 'pemilih.csv');
    r = await admin.req('POST', '/api/admin/voters/import', imp);
    check('impor CSV (titik koma): 30 ditambah', r.status === 200 && r.data.added === 30, JSON.stringify(r.data).slice(0, 200));
    check('impor: duplikat dilewati & baris invalid dilaporkan', r.data.skipped.length === 1 && r.data.errors.length === 1);
    const creds = r.data.credentials;
    check('kode verifikasi dikembalikan sekali', creds.length === 30 && /^[A-Z2-9]{8}$/.test(creds[0].code));
    const dbId = new Database(path.join(DATA, 'identity.db'), { readonly: true });
    const hash = dbId.prepare('SELECT code_hash FROM voters WHERE nis = ?').get('1002').code_hash;
    check('kode disimpan sebagai hash (bukan teks biasa)', hash.startsWith('scrypt$') && !hash.includes(creds[1].code));
    dbId.close();
    const byNis = Object.fromEntries(creds.map((c) => [c.nis, c.code]));

    console.log('\n[Voting sebelum dibuka]');
    const v1 = new Client(); await v1.init();
    r = await v1.post('/api/vote', { candidate_id: 1 });
    check('vote tanpa login ditolak', r.status === 401);
    r = await v1.post('/api/auth/login', { nis: '1001', code: 'SALAHSALAH' });
    check('login pemilih kode salah ditolak', r.status === 401);
    r = await v1.post('/api/auth/login', { nis: '9999', code: byNis['1001'] });
    check('NIS tidak terdaftar ditolak (pesan generik)', r.status === 401);
    r = await v1.post('/api/auth/login', { nis: '1001', code: byNis['1001'].toLowerCase() });
    check('login pemilih berhasil (kode tidak peka huruf besar/kecil)', r.status === 200 && r.data.voter.name === 'Siswa Uji 1' && r.data.voter.class === '7A');
    v1.csrf = r.data.csrf;
    r = await v1.post('/api/vote', { candidate_id: 1 });
    check('vote tanpa konfirmasi identitas ditolak', r.status === 403);
    await v1.post('/api/auth/confirm');
    r = await v1.post('/api/vote', { candidate_id: 1 });
    check('vote saat pemilihan belum dibuka ditolak', r.status === 403 && r.data.code === 'not_open');
    r = await v1.get('/api/public/results');
    check('hasil publik tertutup sebelum selesai', r.status === 403);

    console.log('\n[Kontrol pemilihan]');
    const panitia = new Client(); await panitia.init();
    r = await admin.post('/api/admin/admins', { username: 'panitia1', name: 'Panitia Satu', role: 'panitia' });
    check('buat akun panitia', r.status === 200 && r.data.password);
    const pPw = r.data.password;
    r = await panitia.post('/api/admin/login', { username: 'panitia1', password: pPw });
    panitia.csrf = r.data.csrf;
    r = await panitia.get('/api/admin/stats');
    check('panitia wajib ganti sandi dulu (must_change)', r.status === 403 && r.data.code === 'must_change');
    r = await panitia.post('/api/admin/change-password', { current: pPw, next: 'SandiBaruPanitia1' });
    check('panitia ganti sandi', r.status === 200);
    r = await panitia.get('/api/admin/stats');
    check('panitia dapat melihat statistik', r.status === 200);
    r = await panitia.get('/api/admin/results');
    check('panitia TIDAK dapat melihat hasil', r.status === 403);
    r = await panitia.post('/api/admin/election/open');
    check('panitia TIDAK dapat membuka pemilihan', r.status === 403);

    r = await admin.post('/api/admin/election/open');
    check('superadmin membuka pemilihan', r.status === 200);
    r = await v1.get('/api/public/info');
    check('status publik = open', r.data.status === 'open');

    console.log('\n[Voting & anti-ganda]');
    r = await v1.post('/api/vote', { candidate_id: 9999 });
    check('kandidat tidak valid ditolak', r.status === 400);
    // permintaan bersamaan dari satu pemilih
    const racers = await Promise.all(Array.from({ length: 12 }, () => v1.post('/api/vote', { candidate_id: 2 })));
    const okCount = racers.filter((x) => x.status === 200).length;
    check('12 permintaan bersamaan -> tepat 1 sukses', okCount === 1, racers.map((x) => x.status).join(','));
    r = await v1.post('/api/vote', { candidate_id: 1 });
    check('vote kedua ditolak (409)', r.status === 409);
    r = await v1.get('/api/auth/me');
    check('status "sudah memilih" tercatat', r.data.voter.has_voted === true);
    r = await v1.post('/api/auth/login', { nis: '1001', code: byNis['1001'] });
    check('login ulang tetap bisa, tetapi tidak bisa memilih lagi', r.status === 200 && r.data.voter.has_voted === true);

    // 29 pemilih lain: suara 1 -> 12, 2 -> 10 (termasuk v1), 3 -> 7
    const plan = [];
    for (let i = 2; i <= 30; i++) plan.push([String(1000 + i), i <= 13 ? 1 : i <= 22 ? 2 : 3]);
    // lakukan secara paralel agar menguji konkurensi antar pemilih
    const results = await Promise.all(plan.map(async ([nis, cand]) => {
      const c = new Client(); await c.init();
      const lr = await c.post('/api/auth/login', { nis, code: byNis[nis] });
      c.csrf = lr.data.csrf; await c.post('/api/auth/confirm');
      return (await c.post('/api/vote', { candidate_id: cand })).status;
    }));
    check('29 pemilih lain memilih bersamaan, semua sukses', results.every((s) => s === 200), results.join(','));

    console.log('\n[Penguncian akun]');
    // pemilih baru ditambahkan manual
    r = await admin.post('/api/admin/voters', { nis: 'BARU01', name: 'Siswa Baru', class: '9C' });
    check('tambah pemilih manual', r.status === 200 && r.data.code);
    const newCode = r.data.code;
    const lk = new Client(); await lk.init();
    for (let i = 0; i < 5; i++) await lk.post('/api/auth/login', { nis: 'BARU01', code: 'SALAH123' });
    r = await lk.post('/api/auth/login', { nis: 'BARU01', code: newCode });
    check('akun terkunci setelah 5 kode salah (kode benar pun ditolak)', r.status === 429);
    const vlist = await admin.get('/api/admin/voters?q=BARU01');
    r = await admin.post('/api/admin/voters/reset-codes', { ids: [vlist.data.rows[0].id] });
    check('reset kode membuka kunci', r.status === 200);
    const lk2 = new Client(); await lk2.init();
    r = await lk2.post('/api/auth/login', { nis: 'BARU01', code: r.data.credentials[0].code });
    check('login dengan kode baru berhasil', r.status === 200);
    const voted = (await admin.get('/api/admin/voters?q=1001')).data.rows[0];
    r = await admin.del(`/api/admin/voters/${voted.id}`);
    check('pemilih yang sudah memilih tidak dapat dihapus', r.status === 409);

    console.log('\n[Hasil, persentase, hak akses]');
    r = await admin.get('/api/admin/results');
    const t = r.data.tally;
    check('suara sah = 30', t.valid_votes === 30, JSON.stringify(t));
    const byNo = Object.fromEntries(t.candidates.map((c) => [c.number, c]));
    check('perolehan: no1=12, no2=10, no3=8', byNo[1].votes === 12 && byNo[2].votes === 10 && byNo[3].votes === 8, JSON.stringify(t.candidates.map((c) => c.votes)));
    check('persentase = suara/total sah x 100 (40 / 33.33 / 26.67)', byNo[1].percentage === 40 && byNo[2].percentage === 33.33 && byNo[3].percentage === 26.67);
    check('terdaftar 31, sudah memilih 30, belum 1, partisipasi 96.77%', t.registered === 31 && t.voted === 30 && t.not_voted === 1 && t.participation === 96.77);
    check('konsistensi: tanda memilih = jumlah suara', t.consistency_ok === true && t.invalid_votes === 0);
    r = await admin.get('/api/admin/integrity');
    check('pemeriksaan integritas OK', r.data.ok === true);

    r = await new Client().get('/api/public/results');
    check('hasil publik masih tertutup (belum ditutup)', r.status === 403);
    r = await admin.post('/api/admin/election/publish', { publish: true });
    check('tidak bisa publikasi saat pemilihan berlangsung', r.status === 400);
    r = await admin.post('/api/admin/election/close');
    r = await new Client().get('/api/public/results');
    check('hasil publik masih tertutup (belum dipublikasikan)', r.status === 403);
    r = await admin.post('/api/admin/election/publish', { publish: true });
    check('publikasi setelah ditutup', r.status === 200);
    r = await new Client().get('/api/public/results');
    check('hasil publik tampil setelah ditutup + dipublikasikan', r.status === 200 && r.data.valid_votes === 30 && r.data.candidates.length === 3);
    r = await lk2.post('/api/vote', { candidate_id: 1 });
    check('vote setelah ditutup ditolak', r.status === 403);
    r = await admin.req('POST', '/api/admin/candidates', dup);
    check('kandidat terkunci setelah ada suara', r.status === 409);

    console.log('\n[Kerahasiaan & kekekalan suara]');
    const ball = new Database(path.join(DATA, 'ballots.db'));
    const cols = ball.prepare("PRAGMA table_info('votes')").all().map((c) => c.name).sort().join(',');
    check('tabel suara tidak memuat ID pemilih/waktu (kolom: candidate_id,mac,token)', cols === 'candidate_id,mac,token', cols);
    let blocked = 0;
    try { ball.prepare('UPDATE votes SET candidate_id = 1').run(); } catch { blocked++; }
    try { ball.prepare('DELETE FROM votes').run(); } catch { blocked++; }
    check('UPDATE/DELETE suara diblokir trigger database', blocked === 2);
    ball.close();
    const idb = new Database(path.join(DATA, 'identity.db'));
    let logBlocked = 0;
    try { idb.prepare('DELETE FROM activity_logs').run(); } catch { logBlocked++; }
    check('log aktivitas tidak dapat dihapus', logBlocked === 1);
    const logDump = JSON.stringify(idb.prepare('SELECT * FROM activity_logs').all());
    check('log tidak memuat pilihan kandidat', !/candidate_id|kandidat nomor/i.test(logDump));
    idb.close();

    console.log('\n[QR, ekspor, backup]');
    r = await admin.get('/api/admin/qr?type=login&download=1');
    check('QR login PNG', r.status === 200 && r.data.slice(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])));
    r = await admin.get('/api/admin/qr?type=vote');
    check('QR halaman pemilihan PNG', r.status === 200 && r.headers.get('content-type') === 'image/png');
    r = await admin.get('/api/admin/qr/links');
    check('tautan QR mengarah ke /masuk dan /pilih', r.data.login.endsWith('/masuk') && r.data.vote.endsWith('/pilih'));
    r = await admin.get('/api/admin/results/export.pdf');
    check('ekspor PDF', r.status === 200 && r.data.slice(0, 4).toString() === '%PDF');
    r = await admin.get('/api/admin/results/export.xlsx');
    check('ekspor Excel', r.status === 200 && r.data.slice(0, 2).toString() === 'PK');
    r = await admin.post('/api/admin/backups');
    check('backup database', r.status === 200);
    r = await admin.get('/api/admin/backups');
    check('daftar backup berisi identity & ballots', r.data.some((f) => f.name.startsWith('ballots-')) && r.data.some((f) => f.name.startsWith('identity-')));
    r = await admin.get('/api/admin/logs');
    check('log aktivitas tercatat', r.data.total > 10);

    console.log('\n[Halaman]');
    for (const p of ['/', '/masuk', '/pilih', '/kandidat', '/kandidat/1', '/hasil', '/panduan', '/admin', '/admin/pemilih']) {
      const pr = await fetch(BASE + p);
      check(`halaman ${p} dapat dibuka`, pr.status === 200 && (pr.headers.get('content-type') || '').includes('text/html'));
    }
    const up = await fetch(BASE + (await new Client().get('/api/public/candidates')).data[0].photo);
    check('foto kandidat dapat diakses', up.status === 200 && up.headers.get('content-type').startsWith('image/'));
  } finally {
    server.kill();
  }
  console.log(`\nHasil: ${pass} lulus, ${fail} gagal`);
  fs.rmSync(DATA, { recursive: true, force: true });
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
