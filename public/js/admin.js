/* IPM E-VOTING - dashboard admin / panitia */
(function () {
  'use strict';
  const { esc, fmtDate, num, pct } = Api;
  const STATUS = { not_open: 'Belum Dibuka', open: 'Sedang Berlangsung', closed: 'Telah Ditutup' };
  const COLORS = ['#14573f', '#c9a227', '#2a9a6c', '#8a6d0f', '#6fcf97', '#0a3427', '#e8cd6e', '#4b8f73'];
  const $root = document.getElementById('root');
  const S = { admin: null };
  let timers = []; let charts = {}; let renderId = 0;

  /* ----------------------------------------------------------- util */
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  function toast(msg, type) { const t = document.createElement('div'); t.className = 'toast' + (type === 'err' ? ' err' : ''); t.textContent = msg; document.getElementById('toasts').appendChild(t); setTimeout(() => t.remove(), 5000); }
  const every = (fn, ms) => { const id = setInterval(fn, ms); timers.push(id); };
  function cleanup() { timers.forEach(clearInterval); timers = []; Object.values(charts).forEach((c) => c.destroy()); charts = {}; }
  const toLocalInput = (ms) => { if (!ms) return ''; const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
  const fromLocalInput = (v) => (v ? new Date(v).getTime() : null);
  const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/csv;charset=utf-8' })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  async function call(fn) {
    try { return await fn(); } catch (err) {
      if (err.code === 'unauthenticated') { S.admin = null; showLogin('Sesi berakhir. Silakan masuk kembali.'); throw err; }
      if (err.code === 'must_change') { forcePasswordChange(); throw err; }
      toast(err.message, 'err'); throw err;
    }
  }

  function modal(title, html, opts = {}) {
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.innerHTML = `<div class="modal ${opts.wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><h2>${esc(title)}</h2>${html}</div>`;
    document.body.appendChild(bg);
    const close = () => bg.remove();
    if (!opts.locked) bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(); });
    const first = bg.querySelector('input,select,textarea,button'); if (first) first.focus();
    return { el: bg.firstElementChild, close };
  }
  const confirmBox = (title, msg, okText = 'Ya, lanjutkan', danger) => new Promise((resolve) => {
    const m = modal(title, `<p>${msg}</p><div class="foot"><button class="btn btn-outline btn-sm" data-x>Batal</button><button class="btn ${danger ? 'btn-danger' : 'btn-green'} btn-sm" data-ok>${esc(okText)}</button></div>`);
    $('[data-x]', m.el).onclick = () => { m.close(); resolve(false); };
    $('[data-ok]', m.el).onclick = () => { m.close(); resolve(true); };
  });

  /* ----------------------------------------------------------- login */
  function showLogin(msg) {
    cleanup();
    $root.innerHTML = `<div class="login-wrap"><div class="card"><img src="/img/logo-ipm.svg" alt="" width="64" height="64">
      <h1>Dashboard Admin</h1><p class="note" style="margin-top:0">IPM E-VOTING · khusus panitia</p>
      <div id="lm">${msg ? `<div class="alert err">${esc(msg)}</div>` : ''}</div>
      <form id="lf"><div class="field"><label for="u">Username</label><input id="u" autocomplete="username" autocapitalize="off" required></div>
      <div class="field"><label for="p">Kata sandi</label><input id="p" type="password" autocomplete="current-password" required></div>
      <button class="btn btn-green btn-block" id="lb">MASUK</button></form>
      <p class="note" style="margin-top:14px"><a href="/">← Kembali ke halaman pemilih</a></p></div></div>`;
    $('#lf').onsubmit = async (e) => {
      e.preventDefault();
      const b = $('#lb'); b.disabled = true; b.textContent = 'Memeriksa…';
      try {
        const r = await Api.post('/api/admin/login', { username: $('#u').value, password: $('#p').value });
        await Api.refreshCsrf();
        S.admin = r.admin;
        start();
      } catch (err) { b.disabled = false; b.textContent = 'MASUK'; $('#lm').innerHTML = `<div class="alert err">${esc(err.message)}</div>`; $('#p').value = ''; }
    };
  }

  function passwordForm(locked) {
    const m = modal('Ganti Kata Sandi', `${locked ? '<div class="alert warn">Demi keamanan, ganti kata sandi bawaan Anda sebelum melanjutkan.</div>' : ''}
      <form id="pf"><div class="field"><label>Kata sandi saat ini</label><input type="password" name="cur" autocomplete="current-password" required></div>
      <div class="field"><label>Kata sandi baru (min. 10 karakter)</label><input type="password" name="nw" autocomplete="new-password" minlength="10" required></div>
      <div class="field"><label>Ulangi kata sandi baru</label><input type="password" name="nw2" autocomplete="new-password" required></div>
      <div id="pm"></div><div class="foot">${locked ? '' : '<button type="button" class="btn btn-outline btn-sm" data-x>Batal</button>'}<button class="btn btn-green btn-sm">Simpan</button></div></form>`, { locked });
    const x = $('[data-x]', m.el); if (x) x.onclick = m.close;
    $('#pf', m.el).onsubmit = async (e) => {
      e.preventDefault(); const f = e.target;
      if (f.nw.value !== f.nw2.value) { $('#pm', m.el).innerHTML = '<div class="alert err">Pengulangan kata sandi tidak sama.</div>'; return; }
      try { await Api.post('/api/admin/change-password', { current: f.cur.value, next: f.nw.value }); m.close(); toast('Kata sandi diperbarui.'); if (locked) { S.admin.must_change = false; start(); } }
      catch (err) { $('#pm', m.el).innerHTML = `<div class="alert err">${esc(err.message)}</div>`; }
    };
  }
  const forcePasswordChange = () => { if (!document.querySelector('.modal-bg')) passwordForm(true); };

  /* ----------------------------------------------------------- kerangka */
  const NAV = [
    ['/admin', 'Ringkasan', '▦'], ['/admin/pemilih', 'Pemilih', '👥'], ['/admin/kandidat', 'Kandidat', '🏅'],
    ['/admin/pemilihan', 'Pemilihan', '⚙', 'superadmin'], ['/admin/qr', 'QR Code', '▣'],
    ['/admin/hasil', 'Hasil', '📊', 'superadmin'], ['/admin/log', 'Log Aktivitas', '📜', 'superadmin'], ['/admin/pengaturan', 'Admin & Backup', '🛡', 'superadmin'],
  ];
  const can = (role) => !role || S.admin.role === role;

  function shell() {
    $root.innerHTML = `<div class="mtop"><button id="mb" aria-label="Menu">☰</button><b>IPM E-VOTING · Admin</b></div>
      <div class="shell"><aside class="side" id="side"><a class="brand" href="/admin" data-l><img src="/img/logo-ipm.svg" alt=""><span>IPM E-VOTING<small>Dashboard Panitia</small></span></a>
      ${NAV.filter((n) => can(n[3])).map((n) => `<a class="nv" href="${n[0]}" data-l><span aria-hidden="true">${n[2]}</span>${n[1]}</a>`).join('')}
      <div class="who"><b>${esc(S.admin.name)}</b><span>${S.admin.role === 'superadmin' ? 'Superadmin' : 'Panitia'} · @${esc(S.admin.username)}</span>
        <div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn btn-sm btn-ghost" id="pw">Ganti sandi</button><button class="btn btn-sm btn-ghost" id="lo">Keluar</button></div>
        <a href="/" style="color:var(--gold-l);font-size:.82rem;display:inline-block;margin-top:8px" target="_blank" rel="noopener">Buka situs pemilih ↗</a></div></aside>
      <main class="main" id="page"></main></div>`;
    $('#mb').onclick = () => $('#side').classList.toggle('open');
    $('#pw').onclick = () => passwordForm(false);
    $('#lo').onclick = async () => { try { await Api.post('/api/admin/logout'); await Api.refreshCsrf(); } catch { /* abaikan */ } S.admin = null; history.replaceState({}, '', '/admin'); showLogin(); };
  }

  const pages = {
    '/admin': pageDash, '/admin/pemilih': pageVoters, '/admin/kandidat': pageCandidates, '/admin/pemilihan': pageElection,
    '/admin/qr': pageQR, '/admin/hasil': pageResults, '/admin/log': pageLogs, '/admin/pengaturan': pageSettings,
  };
  const supers = new Set(['/admin/pemilihan', '/admin/hasil', '/admin/log', '/admin/pengaturan']);

  async function route() {
    const token = ++renderId;
    cleanup();
    $('#side') && $('#side').classList.remove('open');
    const path = location.pathname.replace(/\/+$/, '') || '/admin';
    $$('.side a.nv').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === path));
    const fn = pages[path];
    // Elemen halaman baru setiap navigasi agar pendengar peristiwa halaman sebelumnya tidak menumpuk.
    const oldPage = $('#page'); const page = oldPage.cloneNode(false); oldPage.replaceWith(page);
    if (!fn || (supers.has(path) && S.admin.role !== 'superadmin')) { page.innerHTML = '<div class="panel"><h3>Halaman tidak tersedia</h3><p>Anda tidak memiliki akses atau halaman tidak ditemukan.</p></div>'; return; }
    page.innerHTML = '<div class="page-loading"><div class="spin"></div></div>';
    try { await fn(page, token); } catch (err) { if (token === renderId && !err.status) page.innerHTML = `<div class="panel"><div class="alert err">${esc(err.message)}</div></div>`; }
    window.scrollTo({ top: 0 });
  }
  const nav = (p) => { history.pushState({}, '', p); route(); };
  document.addEventListener('click', (e) => { const a = e.target.closest('a[data-l]'); if (!a || e.metaKey || e.ctrlKey) return; e.preventDefault(); nav(a.getAttribute('href')); });
  window.addEventListener('popstate', () => S.admin && route());
  const head = (t, sub, right) => `<div class="ph1"><div><h1>${esc(t)}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}</div><div>${right || ''}</div></div>`;
  const pill = (st) => `<span class="pill dark ${esc(st)}"><span class="dot"></span>${STATUS[st]}</span>`;

  function upsertChart(key, id, cfg) {
    const el = document.getElementById(id); if (!el) return;
    if (charts[key] && charts[key].canvas === el) { charts[key].data = cfg.data; charts[key].update(); return; }
    if (charts[key]) charts[key].destroy();
    charts[key] = new Chart(el, cfg);
  }

  /* ----------------------------------------------------------- ringkasan */
  async function pageDash(page, token) {
    const su = S.admin.role === 'superadmin';
    page.innerHTML = head('Ringkasan', 'Pantauan pemilihan secara langsung (diperbarui otomatis setiap 5 detik).', '<span id="dst"></span>') + `
      <div class="kpis" id="kpis"></div>
      ${su ? '<div id="ctl"></div>' : ''}
      <div class="two">
        <div class="panel"><h3>Partisipasi per Kelas</h3><div class="chart-box"><canvas id="cCls"></canvas></div></div>
        ${su ? '<div class="panel"><h3>Perolehan Suara Sementara <span class="tag y">hanya admin</span></h3><div class="chart-box"><canvas id="cLive"></canvas></div></div>'
        : '<div class="panel"><h3>Catatan</h3><p class="note">Perolehan suara sementara hanya dapat dilihat oleh Superadmin untuk menjaga kerahasiaan selama pemilihan berlangsung.</p></div>'}
      </div>
      ${su ? '<div class="panel"><h3>Tabel Perolehan Sementara</h3><div id="liveTbl"></div></div>' : ''}`;
    const refresh = async () => {
      let st; try { st = await Api.get('/api/admin/stats'); } catch (e) { if (e.code === 'unauthenticated') showLogin('Sesi berakhir. Silakan masuk kembali.'); return; }
      if (token !== renderId) return;
      $('#dst').innerHTML = pill(st.info.status);
      $('#kpis').innerHTML = [['Pemilih terdaftar', num(st.registered), ''], ['Sudah memilih', num(st.voted), 'gold'], ['Belum memilih', num(st.not_voted), ''], ['Partisipasi', pct(st.participation), 'gold'], ['Pasangan calon', num(st.candidates), ''], ['Akun nonaktif', num(st.inactive), '']]
        .map(([l, n, c]) => `<div class="kpi ${c}"><div class="n">${n}</div><div class="l">${l}</div></div>`).join('');
      upsertChart('cls', 'cCls', { type: 'bar', data: { labels: st.classes.map((c) => c.kelas), datasets: [{ label: 'Terdaftar', data: st.classes.map((c) => c.total), backgroundColor: '#cfe6da', borderRadius: 6 }, { label: 'Sudah memilih', data: st.classes.map((c) => c.voted), backgroundColor: '#14573f', borderRadius: 6 }] }, options: { maintainAspectRatio: false, animation: false, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } } });
      if (su) {
        const ctl = $('#ctl');
        if (ctl) ctl.innerHTML = `<div class="panel"><div class="status-line"><b>Kontrol cepat:</b> ${pill(st.info.status)} <span class="note">Mode: ${{ auto: 'jadwal otomatis', open: 'dibuka manual', closed: 'ditutup manual' }[st.manual_state]}</span>
          <span style="flex:1"></span><div class="ctrl"><button class="btn btn-sm btn-green" data-c="open" ${st.info.status === 'open' && st.manual_state === 'open' ? 'disabled' : ''}>Buka sekarang</button>
          <button class="btn btn-sm btn-danger" data-c="close" ${st.info.status === 'closed' && st.manual_state === 'closed' ? 'disabled' : ''}>Tutup sekarang</button>
          <a class="btn btn-sm btn-outline" href="/admin/pemilihan" data-l>Atur jadwal</a></div></div>
          ${st.consistency_ok ? '' : '<div class="alert err" style="margin:12px 0 0">Peringatan: jumlah suara tidak sama dengan jumlah pemilih yang memilih. Periksa halaman Hasil.</div>'}</div>`;
        const r = await Api.get('/api/admin/results'); if (token !== renderId) return;
        const t = r.tally;
        upsertChart('live', 'cLive', { type: 'bar', data: { labels: t.candidates.map((c) => `No. ${c.number}`), datasets: [{ label: 'Suara', data: t.candidates.map((c) => c.votes), backgroundColor: t.candidates.map((_, k) => COLORS[k % COLORS.length]), borderRadius: 8 }] }, options: { maintainAspectRatio: false, animation: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } } });
        $('#liveTbl').innerHTML = `<div class="tbl-wrap"><table class="t"><thead><tr><th>No</th><th>Calon Ketua</th><th>Calon Wakil</th><th>Suara</th><th>%</th></tr></thead><tbody>${t.candidates.map((c) => `<tr><td>${c.number}</td><td>${esc(c.ketua_name)}</td><td>${esc(c.wakil_name)}</td><td><b>${num(c.votes)}</b></td><td>${pct(c.percentage)}</td></tr>`).join('') || '<tr><td colspan="5">Belum ada kandidat.</td></tr>'}</tbody></table></div>`;
      }
    };
    page.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-c]'); if (!b) return;
      const act = b.dataset.c;
      const ok = await confirmBox(act === 'open' ? 'Buka pemilihan sekarang?' : 'Tutup pemilihan sekarang?', act === 'open' ? 'Siswa dapat langsung memberikan suara.' : 'Siswa tidak dapat lagi memberikan suara. Pastikan waktu pemilihan sudah selesai.', act === 'open' ? 'Buka' : 'Tutup', act === 'close');
      if (!ok) return;
      await call(() => Api.post('/api/admin/election/' + act)); toast(act === 'open' ? 'Pemilihan dibuka.' : 'Pemilihan ditutup.'); refresh();
    });
    await refresh();
    every(refresh, 5000);
  }

  /* ----------------------------------------------------------- pemilih */
  async function pageVoters(page, token) {
    const q = { q: '', kelas: '', status: '', page: 1 };
    page.innerHTML = head('Manajemen Pemilih', 'Kelola data siswa yang berhak memilih.', `<div class="ctrl"><button class="btn btn-sm btn-green" id="add">+ Tambah</button><button class="btn btn-sm btn-gold" id="imp">Impor Excel/CSV</button></div>`) + `
      <div class="panel"><div class="toolbar"><input class="grow" id="fq" type="search" placeholder="Cari NIS atau nama…"><select id="fk"><option value="">Semua kelas</option></select>
        <select id="fs"><option value="">Semua status</option><option value="voted">Sudah memilih</option><option value="not_voted">Belum memilih</option><option value="inactive">Nonaktif</option></select>
        <a class="btn btn-sm btn-outline" href="/api/admin/voters/template.csv">Template CSV</a><a class="btn btn-sm btn-outline" href="/api/admin/voters/export.xlsx">Ekspor Excel</a><button class="btn btn-sm btn-outline" id="rk">Reset kode kelas…</button></div>
        <div id="vt"></div></div>`;
    const loadClasses = async () => { const cl = await Api.get('/api/admin/voters/classes'); const sel = $('#fk'); const cur = sel.value; sel.innerHTML = '<option value="">Semua kelas</option>' + cl.map((c) => `<option ${c === cur ? 'selected' : ''}>${esc(c)}</option>`).join(''); };
    const load = async () => {
      const r = await call(() => Api.get('/api/admin/voters?' + new URLSearchParams({ q: q.q, kelas: q.kelas, status: q.status, page: q.page })));
      if (token !== renderId) return;
      $('#vt').innerHTML = `<div class="tbl-wrap"><table class="t"><thead><tr><th>NIS/ID</th><th>Nama</th><th>Kelas</th><th>Akun</th><th>Memilih</th><th></th></tr></thead><tbody>
        ${r.rows.map((v) => `<tr><td class="mono">${esc(v.nis)}</td><td>${esc(v.name)}</td><td>${esc(v.class)}</td>
          <td>${v.active ? '<span class="tag g">Aktif</span>' : '<span class="tag r">Nonaktif</span>'}${v.locked ? ' <span class="tag y">Terkunci</span>' : ''}</td>
          <td>${v.has_voted ? '<span class="tag g">Sudah</span>' : '<span class="tag">Belum</span>'}</td>
          <td class="act"><button class="btn btn-sm btn-outline" data-a="edit" data-id="${v.id}">Edit</button>
            ${v.has_voted ? '' : `<button class="btn btn-sm btn-outline" data-a="code" data-id="${v.id}">Kode baru</button>`}
            <button class="btn btn-sm btn-outline" data-a="tog" data-id="${v.id}" data-on="${v.active ? 1 : 0}">${v.active ? 'Nonaktifkan' : 'Aktifkan'}</button>
            ${v.has_voted ? '' : `<button class="btn btn-sm btn-danger" data-a="del" data-id="${v.id}">Hapus</button>`}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">Belum ada data pemilih.</td></tr>'}
        </tbody></table></div>
        <div class="pager"><span>${num(r.total)} pemilih · halaman ${r.page}/${r.pages}</span><div><button class="btn btn-sm btn-outline" data-p="${r.page - 1}" ${r.page <= 1 ? 'disabled' : ''}>‹ Sebelumnya</button><button class="btn btn-sm btn-outline" data-p="${r.page + 1}" ${r.page >= r.pages ? 'disabled' : ''}>Berikutnya ›</button></div></div>`;
      page._rows = r.rows;
    };
    $('#fq').oninput = debounce((e) => { q.q = e.target.value.trim(); q.page = 1; load(); }, 300);
    $('#fk').onchange = (e) => { q.kelas = e.target.value; q.page = 1; load(); };
    $('#fs').onchange = (e) => { q.status = e.target.value; q.page = 1; load(); };

    const voterForm = (v) => {
      const m = modal(v ? 'Edit Pemilih' : 'Tambah Pemilih', `<form id="vf"><div class="field"><label>NIS / ID Pemilih</label><input name="nis" value="${esc(v ? v.nis : '')}" required maxlength="30"><div class="hint">Gunakan NIS atau ID khusus, bukan NIK.</div></div>
        <div class="field"><label>Nama Lengkap</label><input name="name" value="${esc(v ? v.name : '')}" required maxlength="100"></div>
        <div class="field"><label>Kelas</label><input name="class" value="${esc(v ? v.class : '')}" required maxlength="30" placeholder="mis. 8A"></div>
        <div id="vm"></div><div class="foot"><button type="button" class="btn btn-outline btn-sm" data-x>Batal</button><button class="btn btn-green btn-sm">Simpan</button></div></form>`);
      $('[data-x]', m.el).onclick = m.close;
      $('#vf', m.el).onsubmit = async (e) => {
        e.preventDefault(); const f = e.target; const body = { nis: f.nis.value, name: f.name.value, class: f['class'].value };
        try {
          const r = v ? await Api.put('/api/admin/voters/' + v.id, body) : await Api.post('/api/admin/voters', body);
          m.close(); toast('Data pemilih disimpan.');
          if (!v) showCredentials([{ nis: r.voter.nis, name: r.voter.name, class: r.voter.class, code: r.code }], 'Pemilih ditambahkan');
          load(); loadClasses();
        } catch (err) { $('#vm', m.el).innerHTML = `<div class="alert err">${esc(err.message)}</div>`; }
      };
    };
    $('#add').onclick = () => voterForm(null);
    $('#imp').onclick = () => {
      const m = modal('Impor Data Pemilih', `<p class="note">Unggah berkas <b>.xlsx</b> atau <b>.csv</b> dengan kolom <b>nis, nama, kelas</b> (baris pertama sebagai judul). NIS yang sudah terdaftar akan dilewati. Kode verifikasi dibuat otomatis.</p>
        <form id="if"><div class="field"><input type="file" name="file" accept=".csv,.xlsx,.txt" required></div><div id="im"></div>
        <div class="foot"><a class="btn btn-outline btn-sm" href="/api/admin/voters/template.csv">Unduh template</a><button type="button" class="btn btn-outline btn-sm" data-x>Batal</button><button class="btn btn-green btn-sm" id="ib">Impor</button></div></form>`);
      $('[data-x]', m.el).onclick = m.close;
      $('#if', m.el).onsubmit = async (e) => {
        e.preventDefault(); const b = $('#ib', m.el); b.disabled = true; b.textContent = 'Mengimpor…';
        try {
          const r = await Api.post('/api/admin/voters/import', new FormData(e.target));
          m.close();
          const probs = [...r.errors.map((x) => `Baris ${x.line}: ${x.error}`), ...r.skipped.map((x) => `Baris ${x.line}: NIS ${x.nis} dilewati (${x.reason})`)];
          if (r.credentials.length) showCredentials(r.credentials, `Impor selesai: ${r.added} pemilih ditambahkan`, probs);
          else modal('Impor selesai', `<div class="alert warn">Tidak ada pemilih baru yang ditambahkan.</div>${probs.length ? `<div class="list-err">${probs.map(esc).join('<br>')}</div>` : ''}<div class="foot"><button class="btn btn-green btn-sm" data-x>Tutup</button></div>`).el.querySelector('[data-x]').onclick = (ev) => ev.target.closest('.modal-bg').remove();
          load(); loadClasses();
        } catch (err) { b.disabled = false; b.textContent = 'Impor'; $('#im', m.el).innerHTML = `<div class="alert err">${esc(err.message)}</div>`; }
      };
    };
    $('#rk').onclick = () => {
      const m = modal('Reset Kode Verifikasi per Kelas', `<p class="note">Membuat kode baru untuk seluruh pemilih yang <b>belum memilih</b> pada kelas tertentu (untuk mencetak ulang kartu pemilih). Kode lama tidak berlaku lagi.</p>
        <div class="field"><label>Kelas</label><input id="rkc" placeholder="mis. 8A" list="cls"></div><datalist id="cls">${$$('#fk option').filter((o) => o.value).map((o) => `<option value="${esc(o.value)}">`).join('')}</datalist>
        <div class="foot"><button class="btn btn-outline btn-sm" data-x>Batal</button><button class="btn btn-green btn-sm" id="rkb">Buat kode baru</button></div>`);
      $('[data-x]', m.el).onclick = m.close;
      $('#rkb', m.el).onclick = async () => {
        const kelas = $('#rkc', m.el).value.trim(); if (!kelas) return;
        try { const r = await Api.post('/api/admin/voters/reset-codes', { kelas }); m.close(); if (!r.credentials.length) toast('Tidak ada pemilih yang dapat direset pada kelas itu.', 'err'); else showCredentials(r.credentials, `Kode baru kelas ${kelas}`); load(); } catch (err) { toast(err.message, 'err'); }
      };
    };
    page.onclick = async (e) => {
      const p = e.target.closest('[data-p]'); if (p) { q.page = Number(p.dataset.p); load(); return; }
      const b = e.target.closest('[data-a]'); if (!b) return;
      const id = Number(b.dataset.id); const v = (page._rows || []).find((x) => x.id === id); if (!v) return;
      if (b.dataset.a === 'edit') voterForm(v);
      if (b.dataset.a === 'code') { if (await confirmBox('Buat kode baru?', `Kode lama <b>${esc(v.name)}</b> tidak berlaku lagi.`)) { const r = await call(() => Api.post('/api/admin/voters/reset-codes', { ids: [id] })); showCredentials(r.credentials, 'Kode baru dibuat'); load(); } }
      if (b.dataset.a === 'tog') { const on = b.dataset.on === '1'; if (await confirmBox(on ? 'Nonaktifkan akun?' : 'Aktifkan akun?', `${esc(v.name)} ${on ? 'tidak akan dapat masuk/memilih' : 'dapat masuk dan memilih kembali'}.`)) { await call(() => Api.put(`/api/admin/voters/${id}/active`, { active: !on })); toast('Status akun diperbarui.'); load(); } }
      if (b.dataset.a === 'del') { if (await confirmBox('Hapus pemilih?', `Data <b>${esc(v.name)}</b> akan dihapus permanen.`, 'Hapus', true)) { await call(() => Api.del('/api/admin/voters/' + id)); toast('Pemilih dihapus.'); load(); loadClasses(); } }
    };
    await Promise.all([load(), loadClasses()]);
  }

  async function showCredentials(creds, title, problems) {
    let base = location.origin; try { base = (await Api.get('/api/admin/qr/links')).login; } catch { /* abaikan */ }
    const m = modal(title, `<div class="alert warn"><b>Penting:</b> kode verifikasi hanya ditampilkan sekali ini dan tidak tersimpan dalam bentuk teks. Unduh atau cetak sekarang, lalu bagikan secara pribadi kepada masing-masing siswa.</div>
      ${problems && problems.length ? `<div class="list-err"><b>Catatan impor:</b><br>${problems.map(esc).join('<br>')}</div>` : ''}
      <div class="tbl-wrap" style="max-height:300px;overflow:auto"><table class="t"><thead><tr><th>NIS</th><th>Nama</th><th>Kelas</th><th>Kode</th></tr></thead><tbody>${creds.map((c) => `<tr><td class="mono">${esc(c.nis)}</td><td>${esc(c.name)}</td><td>${esc(c.class)}</td><td class="mono">${esc(c.code)}</td></tr>`).join('')}</tbody></table></div>
      <div class="foot"><button class="btn btn-outline btn-sm" id="dl">Unduh CSV</button><button class="btn btn-outline btn-sm" id="pr">Cetak Kartu Pemilih</button><button class="btn btn-green btn-sm" data-x>Selesai</button></div>`, { wide: true, locked: true });
    $('[data-x]', m.el).onclick = m.close;
    $('#dl', m.el).onclick = () => download('kode-verifikasi-pemilih.csv', '﻿' + 'nis,nama,kelas,kode_verifikasi\r\n' + creds.map((c) => [c.nis, c.name, c.class, c.code].map(csvCell).join(',')).join('\r\n'));
    $('#pr', m.el).onclick = async () => {
      let school = 'Sekolah'; try { school = (await Api.get('/api/admin/election')).school_name; } catch { /* abaikan */ }
      const w = window.open('', '_blank'); if (!w) { toast('Izinkan pop-up untuk mencetak.', 'err'); return; }
      w.document.write(`<!doctype html><meta charset="utf-8"><title>Kartu Pemilih</title><style>body{font-family:Arial,sans-serif;margin:0;padding:12px}.g{display:grid;grid-template-columns:1fr 1fr;gap:10px}.c{border:2px solid #0e4533;border-radius:10px;padding:10px 14px;break-inside:avoid;font-size:12px}.c h4{margin:0 0 6px;color:#0e4533;font-size:13px;border-bottom:2px solid #c9a227;padding-bottom:4px}.c b{display:inline-block;width:70px;color:#555;font-weight:normal}.k{font:700 20px monospace;letter-spacing:3px;background:#f2f8f4;padding:4px 8px;display:inline-block;border-radius:6px}.u{font-size:10px;color:#555;margin-top:6px;word-break:break-all}</style><div class="g">${creds.map((c) => `<div class="c"><h4>KARTU PEMILIH · IPM E-VOTING<br><span style="font-weight:normal;font-size:11px">${esc(school)}</span></h4><div><b>Nama</b>${esc(c.name)}</div><div><b>Kelas</b>${esc(c.class)}</div><div><b>NIS/ID</b>${esc(c.nis)}</div><div><b>Kode</b><span class="k">${esc(c.code)}</span></div><div class="u">Buka: ${esc(base)} · Rahasiakan kode ini.</div></div>`).join('')}</div>`);
      w.document.close(); setTimeout(() => w.print(), 400);
    };
  }

  /* ----------------------------------------------------------- kandidat */
  async function pageCandidates(page, token) {
    let query = '';
    page.innerHTML = head('Manajemen Kandidat', 'Kelola pasangan calon Ketua dan Wakil Ketua IPM.', '<button class="btn btn-sm btn-green" id="addc">+ Tambah Pasangan Calon</button>') + `
      <div id="lockmsg"></div><div class="toolbar"><input class="grow" id="cq" type="search" placeholder="Cari nama kandidat atau nomor urut…"></div><div id="cl"></div>`;
    let data = { rows: [], locked: false };
    const load = async () => {
      data = await call(() => Api.get('/api/admin/candidates?q=' + encodeURIComponent(query)));
      if (token !== renderId) return;
      $('#lockmsg').innerHTML = data.locked ? '<div class="alert warn">Data kandidat <b>dikunci</b> karena sudah ada suara yang masuk (untuk menjaga keadilan pemilihan).</div>' : '';
      $('#addc').disabled = data.locked;
      $('#cl').innerHTML = data.rows.length ? `<div class="cand-admin">${data.rows.map((c) => `<div class="c"><div class="p">${c.photo_url ? `<img src="${esc(c.photo_url)}" alt="">` : '<div style="display:grid;place-items:center;height:100%;color:#cfe3d8">Belum ada foto</div>'}<span class="badge-no">${c.number}</span></div>
        <div class="b"><b>${esc(c.ketua_name)}</b><span class="note">Calon Ketua${c.ketua_class ? ' · ' + esc(c.ketua_class) : ''}</span><b>${esc(c.wakil_name)}</b><span class="note">Calon Wakil Ketua${c.wakil_class ? ' · ' + esc(c.wakil_class) : ''}</span></div>
        <div class="r"><button class="btn btn-sm btn-outline" data-e="${c.id}" ${data.locked ? 'disabled' : ''}>Edit</button><button class="btn btn-sm btn-danger" data-d="${c.id}" ${data.locked ? 'disabled' : ''}>Hapus</button></div></div>`).join('')}</div>`
        : '<div class="panel empty">Belum ada pasangan calon. Klik “Tambah Pasangan Calon”.</div>';
    };
    $('#cq').oninput = debounce((e) => { query = e.target.value.trim(); load(); }, 300);
    const form = (c) => {
      const nextNo = c ? c.number : (Math.max(0, ...data.rows.map((r) => r.number)) + 1);
      const v = (k) => esc(c ? c[k] : '');
      const m = modal(c ? 'Edit Pasangan Calon' : 'Tambah Pasangan Calon', `<form id="cf">
        <div class="upl field"><div class="pv" id="pv">${c && c.photo_url ? `<img src="${esc(c.photo_url)}" alt="">` : 'Foto pasangan'}</div><div style="flex:1"><label>Foto pasangan calon (JPG/PNG/WebP, maks 3 MB)</label><input type="file" name="photo" accept="image/jpeg,image/png,image/webp">
          ${c && c.photo_url ? '<label style="font-weight:500;margin-top:6px"><input type="checkbox" name="remove_photo" value="1" style="width:auto"> Hapus foto</label>' : ''}</div></div>
        <div class="frow"><div class="field"><label>Nomor urut</label><input name="number" type="number" min="1" max="99" value="${nextNo}" required></div><div></div>
        <div class="field"><label>Nama calon Ketua</label><input name="ketua_name" value="${v('ketua_name')}" required maxlength="100"></div><div class="field"><label>Kelas Ketua</label><input name="ketua_class" value="${v('ketua_class')}" maxlength="30"></div>
        <div class="field"><label>Nama calon Wakil Ketua</label><input name="wakil_name" value="${v('wakil_name')}" required maxlength="100"></div><div class="field"><label>Kelas Wakil</label><input name="wakil_class" value="${v('wakil_class')}" maxlength="30"></div></div>
        <div class="field"><label>Profil/pengalaman Ketua</label><textarea name="ketua_bio" maxlength="2000">${v('ketua_bio')}</textarea></div>
        <div class="field"><label>Profil/pengalaman Wakil Ketua</label><textarea name="wakil_bio" maxlength="2000">${v('wakil_bio')}</textarea></div>
        <div class="field"><label>Visi</label><textarea name="vision" maxlength="3000">${v('vision')}</textarea></div>
        <div class="field"><label>Misi (satu poin per baris)</label><textarea name="mission" maxlength="5000">${v('mission')}</textarea></div>
        <div class="field"><label>Program kerja unggulan (satu poin per baris)</label><textarea name="programs" maxlength="5000">${v('programs')}</textarea></div>
        <div class="field"><label>Informasi tambahan</label><textarea name="extra_info" maxlength="3000">${v('extra_info')}</textarea></div>
        <div id="cm"></div><div class="foot"><button type="button" class="btn btn-outline btn-sm" data-x>Batal</button><button class="btn btn-green btn-sm" id="cb">Simpan</button></div></form>`, { wide: true, locked: true });
      $('[data-x]', m.el).onclick = m.close;
      $('input[name=photo]', m.el).onchange = (e) => { const f = e.target.files[0]; if (f) { if (f.size > 3 * 1024 * 1024) { toast('Ukuran foto maksimal 3 MB.', 'err'); e.target.value = ''; return; } $('#pv', m.el).innerHTML = `<img alt="" src="${URL.createObjectURL(f)}">`; } };
      $('#cf', m.el).onsubmit = async (e) => {
        e.preventDefault(); const b = $('#cb', m.el); b.disabled = true; b.textContent = 'Menyimpan…';
        const fd = new FormData(e.target); if (!fd.get('photo') || !fd.get('photo').size) fd.delete('photo');
        try { c ? await Api.put('/api/admin/candidates/' + c.id, fd) : await Api.post('/api/admin/candidates', fd); m.close(); toast('Pasangan calon disimpan.'); load(); }
        catch (err) { b.disabled = false; b.textContent = 'Simpan'; $('#cm', m.el).innerHTML = `<div class="alert err">${esc(err.message)}</div>`; }
      };
    };
    $('#addc').onclick = () => form(null);
    page.onclick = async (e) => {
      const ed = e.target.closest('[data-e]'); const dl = e.target.closest('[data-d]');
      if (ed) form(data.rows.find((r) => r.id === Number(ed.dataset.e)));
      if (dl) { const c = data.rows.find((r) => r.id === Number(dl.dataset.d)); if (await confirmBox('Hapus pasangan calon?', `Pasangan No. ${c.number} <b>${esc(c.ketua_name)} &amp; ${esc(c.wakil_name)}</b> akan dihapus permanen.`, 'Hapus', true)) { await call(() => Api.del('/api/admin/candidates/' + c.id)); toast('Pasangan calon dihapus.'); load(); } }
    };
    await load();
  }

  /* ----------------------------------------------------------- pemilihan */
  async function pageElection(page, token) {
    const e = await call(() => Api.get('/api/admin/election'));
    if (token !== renderId) return;
    const modeTxt = { auto: 'Mengikuti jadwal otomatis', open: 'Dibuka manual (tetap terbuka sampai ditutup manual)', closed: 'Ditutup manual' };
    page.innerHTML = head('Manajemen Pemilihan', 'Atur identitas, jadwal, serta buka/tutup pemilihan.', `<span id="est">${pill(e.status)}</span>`) + `
      <div class="panel"><h3>Kontrol Pemilihan</h3><p class="note">Mode saat ini: <b>${modeTxt[e.manual_state]}</b>. Status dihitung oleh server berdasarkan jadwal, kecuali dibuka/ditutup manual.</p>
        <div class="ctrl"><button class="btn btn-green btn-sm" data-c="open">Buka pemilihan sekarang</button><button class="btn btn-danger btn-sm" data-c="close">Tutup pemilihan sekarang</button><button class="btn btn-outline btn-sm" data-c="auto">Kembali ke jadwal otomatis</button></div>
        <hr style="border:0;border-top:1px solid var(--line);margin:16px 0">
        <div class="status-line"><b>Publikasi hasil:</b> ${e.results_published ? '<span class="tag g">Sudah dipublikasikan</span>' : '<span class="tag">Belum dipublikasikan</span>'}
          <button class="btn btn-sm ${e.results_published ? 'btn-outline' : 'btn-gold'}" data-c="pub" data-v="${e.results_published ? 0 : 1}" ${!e.results_published && e.status !== 'closed' ? 'disabled' : ''}>${e.results_published ? 'Tarik publikasi' : 'Publikasikan hasil akhir'}</button></div>
        <p class="note">Hasil hanya tampil untuk publik jika pemilihan sudah <b>ditutup</b> dan Anda mengizinkan publikasi. Selama pemilihan berlangsung hasil sementara hanya dapat dilihat Superadmin.</p></div>
      <form id="ef"><div class="panel"><h3>Identitas &amp; Jadwal</h3>
        <div class="frow"><div class="field"><label>Nama sekolah</label><input name="school_name" value="${esc(e.school_name)}" required></div><div class="field"><label>Nama organisasi (mis. PR IPM …)</label><input name="ipm_name" value="${esc(e.ipm_name)}"></div>
        <div class="field"><label>Nama pemilihan</label><input name="name" value="${esc(e.name)}" required></div><div class="field"><label>Periode kepengurusan</label><input name="period" value="${esc(e.period)}"></div></div>
        <div class="field"><label>Deskripsi singkat (tampil di beranda)</label><textarea name="description" maxlength="1000">${esc(e.description)}</textarea></div>
        <div class="frow"><div class="field"><label>Waktu pembukaan</label><input type="datetime-local" name="start" value="${toLocalInput(e.start_at)}"></div><div class="field"><label>Waktu penutupan</label><input type="datetime-local" name="end" value="${toLocalInput(e.end_at)}"></div></div>
        <div class="field"><label>Alamat website resmi (untuk QR Code)</label><input name="public_url" value="${esc(e.public_url)}" placeholder="https://evoting.namasekolah.sch.id"><div class="hint">Isi dengan alamat yang dibuka siswa. Jika kosong, alamat yang sedang Anda pakai saat ini digunakan.</div></div>
        <div id="em"></div><button class="btn btn-green btn-sm">Simpan Pengaturan</button></div></form>
      <div class="panel"><h3>Logo</h3><div class="two">
        ${['ipm', 'school'].map((w) => `<div class="upl"><div class="logo-pv">${e['logo_' + w + '_url'] ? `<img src="${esc(e['logo_' + w + '_url'])}" alt="">` : 'Belum ada'}</div><div><b>Logo ${w === 'ipm' ? 'IPM' : 'sekolah'}</b><br><input type="file" data-logo="${w}" accept="image/jpeg,image/png,image/webp">${e['logo_' + w + '_url'] ? `<br><button class="btn btn-sm btn-outline" style="margin-top:6px" data-rm="${w}">Hapus logo</button>` : ''}</div></div>`).join('')}</div></div>`;
    $('#ef').onsubmit = async (ev) => {
      ev.preventDefault(); const f = ev.target;
      try {
        await Api.put('/api/admin/election', { name: f.name.value, period: f.period.value, school_name: f.school_name.value, ipm_name: f.ipm_name.value, description: f.description.value, start_at: fromLocalInput(f.start.value), end_at: fromLocalInput(f.end.value), public_url: f.public_url.value });
        toast('Pengaturan disimpan.'); route();
      } catch (err) { $('#em').innerHTML = `<div class="alert err">${esc(err.message)}</div>`; }
    };
    page.addEventListener('change', async (ev) => {
      const inp = ev.target.closest('[data-logo]'); if (!inp || !inp.files[0]) return;
      const fd = new FormData(); fd.append('logo', inp.files[0]);
      try { await Api.post('/api/admin/election/logo/' + inp.dataset.logo, fd); toast('Logo diperbarui.'); route(); } catch (err) { toast(err.message, 'err'); }
    });
    page.addEventListener('click', async (ev) => {
      const rm = ev.target.closest('[data-rm]');
      if (rm) { await call(() => Api.del('/api/admin/election/logo/' + rm.dataset.rm)); toast('Logo dihapus.'); route(); return; }
      const b = ev.target.closest('[data-c]'); if (!b) return;
      const a = b.dataset.c;
      const txt = { open: ['Buka pemilihan sekarang?', 'Siswa dapat langsung memberikan suara.'], close: ['Tutup pemilihan sekarang?', 'Siswa tidak dapat lagi memberikan suara.'], auto: ['Kembali ke jadwal otomatis?', 'Status akan mengikuti waktu pembukaan dan penutupan yang diatur.'], pub: [b.dataset.v === '1' ? 'Publikasikan hasil?' : 'Tarik publikasi hasil?', b.dataset.v === '1' ? 'Seluruh siswa dapat melihat hasil akhir pemilihan.' : 'Hasil tidak lagi tampil untuk publik.'] }[a];
      if (!(await confirmBox(txt[0], txt[1], 'Ya, lanjutkan', a === 'close'))) return;
      await call(() => (a === 'pub' ? Api.post('/api/admin/election/publish', { publish: b.dataset.v === '1' }) : Api.post('/api/admin/election/' + a)));
      toast('Berhasil diperbarui.'); route();
    });
  }

  /* ----------------------------------------------------------- QR */
  async function pageQR(page, token) {
    const l = await call(() => Api.get('/api/admin/qr/links'));
    if (token !== renderId) return;
    const t = Date.now();
    const box = (type, title, desc, url) => `<div class="panel qrbox"><h3>${title}</h3><img src="/api/admin/qr?type=${type}&size=700&t=${t}" alt="QR Code ${title}"><code>${esc(url)}</code><p class="note">${desc}</p>
      <div class="ctrl" style="justify-content:center"><a class="btn btn-sm btn-green" href="/api/admin/qr?type=${type}&size=1200&download=1">Unduh PNG</a><button class="btn btn-sm btn-outline" data-pr="${type}" data-t="${esc(title)}">Cetak</button><button class="btn btn-sm btn-outline" data-cp="${esc(url)}">Salin tautan</button></div></div>`;
    page.innerHTML = head('QR Code Akses', 'Bagikan QR Code agar siswa mudah membuka website. QR Code tidak menggantikan login.') +
      (l.configured ? '' : '<div class="alert warn">Alamat website resmi belum diatur. QR Code memakai alamat yang sedang Anda buka (<b>' + esc(l.base) + '</b>). Jika ini bukan alamat yang dipakai siswa (mis. <i>localhost</i>), atur di menu <a href="/admin/pemilihan" data-l>Pemilihan</a> sebelum mencetak.</div>') +
      `<div class="two">${box('login', 'QR Halaman Login', 'Mengarah ke halaman masuk pemilih.', l.login)}${box('vote', 'QR Halaman Pemilihan', 'Mengarah ke halaman pemilihan (siswa tetap harus login dan verifikasi).', l.vote)}</div>`;
    page.onclick = async (e) => {
      const pr = e.target.closest('[data-pr]'); const cp = e.target.closest('[data-cp]');
      if (cp) { try { await navigator.clipboard.writeText(cp.dataset.cp); toast('Tautan disalin.'); } catch { toast('Salin manual: ' + cp.dataset.cp, 'err'); } }
      if (pr) {
        const w = window.open('', '_blank'); if (!w) { toast('Izinkan pop-up untuk mencetak.', 'err'); return; }
        const link = pr.dataset.pr === 'vote' ? l.vote : l.login;
        w.document.write(`<!doctype html><meta charset="utf-8"><title>${esc(pr.dataset.t)}</title><style>body{font-family:Arial,sans-serif;text-align:center;padding:30px;color:#0a3427}h1{margin:0 0 4px;font-size:32px}h2{margin:0 0 18px;font-weight:normal;color:#9c7c14}img{width:420px;max-width:90%}p{font-size:18px}code{font-size:15px}</style><h1>IPM E-VOTING</h1><h2>Satu Suara, Menentukan Masa Depan Organisasi.</h2><img src="/api/admin/qr?type=${pr.dataset.pr}&size=900" alt=""><p><b>Pindai untuk ${pr.dataset.pr === 'vote' ? 'memilih' : 'masuk'}</b></p><code>${esc(link)}</code><p style="font-size:13px;color:#555">Gunakan NIS dan kode verifikasi pribadi dari panitia.</p>`);
        w.document.close(); const im = w.document.querySelector('img'); const go = () => w.print(); im.complete ? setTimeout(go, 300) : (im.onload = () => setTimeout(go, 300));
      }
    };
  }

  /* ----------------------------------------------------------- hasil */
  async function pageResults(page, token) {
    page.innerHTML = head('Hasil Pemilihan', 'Dihitung otomatis dari database suara.', `<div class="ctrl"><a class="btn btn-sm btn-green" href="/api/admin/results/export.pdf">Unduh PDF</a><a class="btn btn-sm btn-outline" href="/api/admin/results/export.xlsx">Unduh Excel</a></div>`) + '<div id="rs"></div>';
    const refresh = async () => {
      const r = await Api.get('/api/admin/results').catch((e) => { if (e.code === 'unauthenticated') showLogin('Sesi berakhir.'); throw e; });
      if (token !== renderId) return;
      const t = r.tally;
      const integ = await Api.get('/api/admin/integrity').catch(() => null);
      $('#rs').innerHTML = `<div class="status-line" style="margin-bottom:14px">${pill(r.status)} ${r.published ? '<span class="tag g">Hasil dipublikasikan</span>' : '<span class="tag">Belum dipublikasikan</span>'}
        ${integ ? `<span class="${integ.ok ? 'check-ok' : 'check-bad'}">${integ.ok ? '✔ Integritas suara terverifikasi' : '✖ Integritas suara bermasalah'}</span>` : ''}</div>
        ${r.status !== 'closed' ? '<div class="alert warn">Pemilihan belum ditutup. Ini hasil <b>sementara</b> dan hanya terlihat oleh Anda.</div>' : ''}
        <div class="kpis">${[['Terdaftar', num(t.registered)], ['Sudah memilih', num(t.voted)], ['Belum memilih', num(t.not_voted)], ['Suara sah', num(t.valid_votes)], ['Suara tidak sah', num(t.invalid_votes)], ['Partisipasi', pct(t.participation)]].map(([l, n]) => `<div class="kpi"><div class="n">${n}</div><div class="l">${l}</div></div>`).join('')}</div>
        ${t.tie ? '<div class="alert warn">Perolehan suara tertinggi sama (seri).</div>' : ''}
        <div class="two"><div class="panel"><h3>Persentase Suara</h3><div class="chart-box"><canvas id="rp"></canvas></div></div><div class="panel"><h3>Jumlah Suara</h3><div class="chart-box"><canvas id="rb"></canvas></div></div></div>
        <div class="panel"><h3>Perolehan Suara</h3><div class="tbl-wrap"><table class="t"><thead><tr><th>No</th><th></th><th>Pasangan Calon</th><th>Suara</th><th>Persentase</th></tr></thead><tbody>${t.candidates.map((c) => `<tr><td><b>${c.number}</b></td><td style="width:48px">${c.photo ? `<img src="${esc(c.photo)}" alt="" style="width:40px;height:48px;object-fit:cover;border-radius:6px">` : ''}</td><td>${esc(c.ketua_name)} &amp; ${esc(c.wakil_name)} ${c.leading && t.valid_votes ? '<span class="tag y">Unggul</span>' : ''}</td><td><b>${num(c.votes)}</b></td>
          <td style="min-width:180px"><div class="bar" style="margin:0 0 4px"><i style="width:${c.percentage}%;transition:none"></i></div>${pct(c.percentage)}</td></tr>`).join('')}</tbody></table></div>
          <p class="note" style="margin-top:10px">Persentase = (jumlah suara kandidat ÷ total suara sah) × 100%.</p></div>
        <div class="panel"><h3>Partisipasi per Kelas</h3><div class="tbl-wrap"><table class="t"><thead><tr><th>Kelas</th><th>Terdaftar</th><th>Sudah memilih</th><th>Partisipasi</th></tr></thead><tbody>${r.classes.map((c) => `<tr><td>${esc(c.kelas)}</td><td>${c.total}</td><td>${c.voted}</td><td>${pct(c.total ? (c.voted / c.total) * 100 : 0)}</td></tr>`).join('')}</tbody></table></div></div>`;
      const labels = t.candidates.map((c) => `No. ${c.number}`); const colors = t.candidates.map((_, k) => COLORS[k % COLORS.length]);
      upsertChart('rp', 'rp', { type: 'pie', data: { labels, datasets: [{ data: t.candidates.map((c) => c.votes), backgroundColor: colors, borderColor: '#fff', borderWidth: 2 }] }, options: { maintainAspectRatio: false, animation: false, plugins: { legend: { position: 'bottom' } } } });
      upsertChart('rb', 'rb', { type: 'bar', data: { labels, datasets: [{ label: 'Suara', data: t.candidates.map((c) => c.votes), backgroundColor: colors, borderRadius: 8 }] }, options: { maintainAspectRatio: false, animation: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } } });
    };
    await refresh();
    every(async () => { try { charts = {}; await refresh(); } catch { /* abaikan */ } }, 10000);
  }

  /* ----------------------------------------------------------- log */
  async function pageLogs(page, token) {
    const q = { q: '', page: 1 };
    page.innerHTML = head('Log Aktivitas', 'Catatan tindakan administrasi. Log tidak dapat diubah atau dihapus.') + '<div class="panel"><div class="toolbar"><input class="grow" id="lq" type="search" placeholder="Cari aktivitas, pelaku, atau detail…"></div><div id="lt"></div></div>';
    const load = async () => {
      const r = await call(() => Api.get('/api/admin/logs?' + new URLSearchParams(q)));
      if (token !== renderId) return;
      $('#lt').innerHTML = `<div class="tbl-wrap"><table class="t"><thead><tr><th>Waktu</th><th>Pelaku</th><th>Aktivitas</th><th>Detail</th><th>IP</th></tr></thead><tbody>${r.rows.map((l) => `<tr><td style="white-space:nowrap">${esc(fmtDate(l.ts, { dateStyle: 'short', timeStyle: 'medium' }))}</td><td>${esc(l.actor_type)}${l.actor_name ? ' · ' + esc(l.actor_name) : ''}</td><td><span class="tag">${esc(l.action)}</span></td><td>${esc(l.detail || '')}</td><td class="note">${esc(l.ip || '')}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">Belum ada aktivitas.</td></tr>'}</tbody></table></div>
        <div class="pager"><span>${num(r.total)} catatan · halaman ${r.page}/${r.pages}</span><div><button class="btn btn-sm btn-outline" data-p="${r.page - 1}" ${r.page <= 1 ? 'disabled' : ''}>‹</button><button class="btn btn-sm btn-outline" data-p="${r.page + 1}" ${r.page >= r.pages ? 'disabled' : ''}>›</button></div></div>`;
    };
    $('#lq').oninput = debounce((e) => { q.q = e.target.value.trim(); q.page = 1; load(); }, 300);
    page.onclick = (e) => { const p = e.target.closest('[data-p]'); if (p) { q.page = Number(p.dataset.p); load(); } };
    await load();
  }

  /* ----------------------------------------------------------- pengaturan: admin & backup */
  async function pageSettings(page, token) {
    page.innerHTML = head('Admin & Backup', 'Kelola akun panitia dan cadangan database.', '<button class="btn btn-sm btn-green" id="addA">+ Tambah Akun</button>') + '<div class="panel"><h3>Akun Admin/Panitia</h3><div id="al"></div></div><div class="panel"><h3>Backup Database</h3><p class="note">Backup otomatis dibuat setiap 6 jam dan saat server dinyalakan. Setiap backup berisi dua berkas: <b>identity</b> (pemilih, kandidat, pengaturan, log) dan <b>ballots</b> (suara). Simpan di tempat aman.</p><div class="ctrl" style="margin-bottom:12px"><button class="btn btn-sm btn-green" id="bk">Buat backup sekarang</button></div><div id="bl"></div></div>';
    const loadA = async () => {
      const a = await call(() => Api.get('/api/admin/admins')); if (token !== renderId) return;
      $('#al').innerHTML = `<div class="tbl-wrap"><table class="t"><thead><tr><th>Username</th><th>Nama</th><th>Peran</th><th>Status</th><th>Login terakhir</th><th></th></tr></thead><tbody>${a.map((x) => `<tr><td class="mono">${esc(x.username)}</td><td>${esc(x.name)}</td><td><span class="tag ${x.role === 'superadmin' ? 'y' : ''}">${x.role === 'superadmin' ? 'Superadmin' : 'Panitia'}</span></td><td>${x.active ? '<span class="tag g">Aktif</span>' : '<span class="tag r">Nonaktif</span>'}</td><td>${x.last_login ? esc(fmtDate(x.last_login, { dateStyle: 'short', timeStyle: 'short' })) : '-'}</td>
        <td class="act"><button class="btn btn-sm btn-outline" data-rp="${x.id}">Reset sandi</button>${x.id !== S.admin.id ? `<button class="btn btn-sm btn-outline" data-ac="${x.id}" data-on="${x.active ? 1 : 0}">${x.active ? 'Nonaktifkan' : 'Aktifkan'}</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
      page._admins = a;
    };
    const loadB = async () => {
      const b = await call(() => Api.get('/api/admin/backups')); if (token !== renderId) return;
      $('#bl').innerHTML = b.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Berkas</th><th>Ukuran</th><th></th></tr></thead><tbody>${b.slice(0, 20).map((f) => `<tr><td class="mono">${esc(f.name)}</td><td>${(f.size / 1024).toFixed(0)} KB</td><td class="act"><a class="btn btn-sm btn-outline" href="/api/admin/backups/${esc(f.name)}">Unduh</a></td></tr>`).join('')}</tbody></table></div>` : '<p class="note">Belum ada backup.</p>';
    };
    const showPw = (title, username, password) => { const m = modal(title, `<div class="alert warn">Catat kata sandi sementara ini. Pengguna wajib menggantinya saat masuk pertama kali. Kata sandi tidak dapat ditampilkan lagi.</div><p>Username: <span class="mono">${esc(username)}</span><br>Kata sandi: <span class="mono">${esc(password)}</span></p><div class="foot"><button class="btn btn-green btn-sm" data-x>Selesai</button></div>`, { locked: true }); $('[data-x]', m.el).onclick = m.close; };
    $('#addA').onclick = () => {
      const m = modal('Tambah Akun', `<form id="af"><div class="field"><label>Username</label><input name="username" required maxlength="30" autocapitalize="off"></div><div class="field"><label>Nama lengkap</label><input name="name" required></div>
        <div class="field"><label>Peran</label><select name="role"><option value="panitia">Panitia (kelola pemilih & kandidat, lihat partisipasi)</option><option value="superadmin">Superadmin (akses penuh)</option></select></div><div id="am"></div>
        <div class="foot"><button type="button" class="btn btn-outline btn-sm" data-x>Batal</button><button class="btn btn-green btn-sm">Buat akun</button></div></form>`);
      $('[data-x]', m.el).onclick = m.close;
      $('#af', m.el).onsubmit = async (e) => { e.preventDefault(); const f = e.target; try { const r = await Api.post('/api/admin/admins', { username: f.username.value, name: f.name.value, role: f.role.value }); m.close(); showPw('Akun dibuat', r.username, r.password); loadA(); } catch (err) { $('#am', m.el).innerHTML = `<div class="alert err">${esc(err.message)}</div>`; } };
    };
    $('#bk').onclick = async () => { try { await Api.post('/api/admin/backups'); toast('Backup dibuat.'); loadB(); } catch (e) { toast(e.message, 'err'); } };
    page.onclick = async (e) => {
      const rp = e.target.closest('[data-rp]'); const ac = e.target.closest('[data-ac]');
      if (rp) { const x = page._admins.find((a) => a.id === Number(rp.dataset.rp)); if (await confirmBox('Reset kata sandi?', `Kata sandi <b>${esc(x.username)}</b> akan diganti sandi sementara.`)) { const r = await call(() => Api.put('/api/admin/admins/' + x.id, { reset_password: true })); showPw('Sandi direset', x.username, r.password); } }
      if (ac) { const x = page._admins.find((a) => a.id === Number(ac.dataset.ac)); const on = ac.dataset.on === '1'; if (await confirmBox(on ? 'Nonaktifkan akun?' : 'Aktifkan akun?', esc(x.username))) { await call(() => Api.put('/api/admin/admins/' + x.id, { active: !on })); loadA(); } }
    };
    await Promise.all([loadA(), loadB()]);
  }

  /* ----------------------------------------------------------- mulai */
  function start() {
    if (S.admin.must_change) { shell(); forcePasswordChange(); return; }
    shell();
    route();
  }
  (async () => {
    try {
      const me = await Api.get('/api/admin/me');
      if (me.logged_in) { S.admin = me.admin; start(); } else showLogin();
    } catch (err) { $root.innerHTML = `<div class="login-wrap"><div class="card"><div class="alert err">${esc(err.message)}</div></div></div>`; }
  })();
})();
