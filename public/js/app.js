/* IPM E-VOTING - antarmuka siswa (SPA ringan tanpa build) */
(function () {
  'use strict';
  const { esc, lines, fmtDate, num, pct } = Api;
  const TAGLINE = 'Satu Suara, Menentukan Masa Depan Organisasi.';
  const STATUS = { not_open: 'Belum Dibuka', open: 'Sedang Berlangsung', closed: 'Telah Ditutup' };
  const COLORS = ['#14573f', '#c9a227', '#2a9a6c', '#8a6d0f', '#6fcf97', '#0a3427', '#e8cd6e', '#4b8f73'];

  const state = { info: null, me: { logged_in: false }, offset: 0 };
  let timers = [];
  let renderId = 0;
  let submitting = false;

  const $app = document.getElementById('app');
  $app.innerHTML = '<header class="topbar" id="hdr"></header><main id="view"></main><footer class="footer" id="ftr"></footer>';
  const $hdr = document.getElementById('hdr');
  const $view = document.getElementById('view');
  const $ftr = document.getElementById('ftr');

  /* ---------------------------------------------------------- util */
  const now = () => Date.now() + state.offset;
  function toast(msg, type) {
    const t = document.createElement('div');
    t.className = 'toast' + (type === 'err' ? ' err' : '');
    t.textContent = msg;
    document.getElementById('toasts').appendChild(t);
    setTimeout(() => t.remove(), 5000);
  }
  function clearTimers() { timers.forEach(clearInterval); timers = []; }
  const every = (fn, ms) => { const id = setInterval(fn, ms); timers.push(id); return id; };
  const logoIpm = () => (state.info && state.info.logo_ipm) || '/img/logo-ipm.svg';
  const logoSchool = () => (state.info && state.info.logo_school) || '/img/logo-sekolah.svg';
  const initials = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

  function photo(c, big) {
    return c.photo
      ? `<img src="${esc(c.photo)}" alt="Foto pasangan calon nomor ${c.number}" loading="lazy">`
      : `<div class="ph" aria-hidden="true">${esc(initials(c.ketua_name))}${esc(initials(c.wakil_name))}</div>`;
  }
  const namesHtml = (c) => `<div class="nm">${esc(c.ketua_name)}<small>Calon Ketua</small></div><div class="nm">${esc(c.wakil_name)}<small>Calon Wakil Ketua</small></div>`;

  async function refreshInfo() {
    const prev = state.info && state.info.status;
    const info = await Api.get('/api/public/info');
    state.offset = info.server_time - Date.now();
    state.info = info;
    return prev;
  }
  async function refreshMe() {
    try { state.me = await Api.get('/api/auth/me'); } catch { state.me = { logged_in: false }; }
  }

  function go(path, replace) {
    if (replace) history.replaceState({}, '', path); else history.pushState({}, '', path);
    return render();
  }

  /* ---------------------------------------------------------- kerangka */
  function renderHeader() {
    const i = state.info || {};
    const p = location.pathname;
    const act = (path) => (p === path || (path !== '/' && p.startsWith(path)) ? 'active' : '');
    const showResults = i.status === 'closed' && i.results_published;
    const me = state.me;
    $hdr.innerHTML = `<div class="wrap">
      <a class="brand" href="/" data-link><img src="${esc(logoIpm())}" alt="Logo IPM"><span>IPM E-VOTING<small>Pemilihan Raya Sekolah</small></span></a>
      <button class="burger" id="burger" aria-label="Buka menu" aria-expanded="false">☰</button>
      <nav class="nav" id="nav" aria-label="Menu utama">
        <a href="/" data-link class="${p === '/' ? 'active' : ''}">Beranda</a>
        <a href="/kandidat" data-link class="${act('/kandidat')}">Kandidat</a>
        <a href="/panduan" data-link class="${act('/panduan')}">Panduan</a>
        ${showResults ? `<a href="/hasil" data-link class="${act('/hasil')}">Hasil</a>` : ''}
        ${me.logged_in ? `<button type="button" id="logoutBtn" title="Keluar dari akun ${esc(me.voter.name)}">Keluar</button>` : `<a href="/masuk" data-link class="${act('/masuk')}">Masuk</a>`}
        ${i.status === 'open' && !(me.logged_in && me.voter.has_voted) ? '<a href="/pilih" data-link class="cta">MEMILIH</a>' : ''}
      </nav></div>`;
    const nav = document.getElementById('nav');
    document.getElementById('burger').onclick = (e) => { const o = nav.classList.toggle('open'); e.currentTarget.setAttribute('aria-expanded', o); };
    const lb = document.getElementById('logoutBtn');
    if (lb) lb.onclick = logout;

    $ftr.innerHTML = `<div class="wrap">
      <div class="fb"><img src="${esc(logoIpm())}" alt=""><img src="${esc(logoSchool())}" alt="">
        <div><b>IPM E-VOTING</b><br>${esc(i.school_name || '')} · ${esc(i.ipm_name || '')}</div></div>
      <div>${esc(TAGLINE)}<br>© ${new Date().getFullYear()} ${esc(i.school_name || 'IPM')}. Seluruh hak dilindungi.</div></div>`;
  }

  async function logout() {
    try { await Api.post('/api/auth/logout'); await Api.refreshCsrf(); } catch { /* abaikan */ }
    state.me = { logged_in: false };
    toast('Anda telah keluar.');
    go('/');
  }

  /* ---------------------------------------------------------- penghitung mundur */
  function countdownHTML(id) {
    return `<div class="countdown" id="${id}" aria-live="off">${['hari', 'jam', 'menit', 'detik'].map((u) => `<div><b data-u="${u}">00</b><small>${u}</small></div>`).join('')}</div>`;
  }
  function runCountdown(id, target, onDone) {
    const el = document.getElementById(id);
    if (!el) return;
    const tick = () => {
      let s = Math.max(0, Math.floor((target - now()) / 1000));
      const parts = { hari: Math.floor(s / 86400), jam: Math.floor((s % 86400) / 3600), menit: Math.floor((s % 3600) / 60), detik: s % 60 };
      for (const [u, v] of Object.entries(parts)) { const b = el.querySelector(`[data-u="${u}"]`); if (b) b.textContent = String(v).padStart(2, '0'); }
      if (s <= 0) { clearInterval(iv); onDone && onDone(); }
    };
    const iv = every(tick, 1000);
    tick();
  }

  /* ---------------------------------------------------------- beranda */
  function viewHome() {
    const i = state.info;
    document.title = 'IPM E-VOTING — ' + TAGLINE;
    const canCount = i.status === 'not_open' && i.start_at && i.start_at > now();
    const showResults = i.status === 'closed' && i.results_published;
    const voted = state.me.logged_in && state.me.voter.has_voted;
    $view.innerHTML = `
    <section class="hero"><div class="wrap">
      <div>
        <div class="logos"><img src="${esc(logoIpm())}" alt="Logo IPM"><span class="sep"></span><img src="${esc(logoSchool())}" alt="Logo ${esc(i.school_name)}"></div>
        <div class="kicker">IPM E-VOTING · ${esc(i.school_name)}</div>
        <p class="tagline">“${esc(TAGLINE)}”</p>
        <h1>Pemilihan Ketua dan Wakil Ketua <em>IPM</em></h1>
        <p class="lead">${esc(i.description)}</p>
        <div style="margin:18px 0 0"><span class="pill ${esc(i.status)}"><span class="dot"></span>Status: ${STATUS[i.status]}</span></div>
        <div class="actions">
          ${voted ? '<span class="pill" style="padding:12px 18px">✔ Anda sudah menggunakan hak pilih</span>'
            : `<a class="btn btn-gold" href="/pilih" data-link>MULAI MEMILIH</a>`}
          <a class="btn btn-ghost" href="/kandidat" data-link>Informasi Kandidat</a>
          ${showResults ? '<a class="btn btn-ghost" href="/hasil" data-link>Lihat Hasil</a>' : ''}
        </div>
      </div>
      <div class="art"><img src="/img/hero.svg" alt="Ilustrasi pelajar memasukkan surat suara ke kotak suara"></div>
    </div></section>

    <section class="info-strip"><div class="wrap"><div class="grid">
      <div class="info-card"><div class="lbl">Periode Kepengurusan</div><div class="val">${esc(i.period)}</div></div>
      <div class="info-card"><div class="lbl">Jadwal Pelaksanaan</div>
        <div class="val" style="font-size:.98rem">${i.start_at ? `${esc(fmtDate(i.start_at, { dateStyle: 'medium', timeStyle: 'short' }))}<br>s.d. ${esc(fmtDate(i.end_at, { dateStyle: 'medium', timeStyle: 'short' }))}` : 'Akan diumumkan panitia'}</div></div>
      <div class="info-card"><div class="lbl">${canCount ? 'Pemilihan dibuka dalam' : 'Status Pemilihan'}</div>
        ${canCount ? countdownHTML('cd') : `<div class="val">${STATUS[i.status]}</div>`}</div>
    </div></div></section>

    <section class="section"><div class="wrap">
      <h2>Cara Memilih</h2>
      <p class="sub">Mudah dan cepat — selesai dalam kurang dari dua menit.</p>
      <div class="steps" style="margin-top:28px">
        <div class="step"><h3>Masuk</h3><p>Gunakan NIS dan kode verifikasi dari panitia, atau pindai QR Code.</p></div>
        <div class="step"><h3>Verifikasi</h3><p>Pastikan nama dan kelas yang tampil adalah milikmu.</p></div>
        <div class="step"><h3>Pilih Foto</h3><p>Ketuk foto pasangan calon pilihanmu.</p></div>
        <div class="step"><h3>Konfirmasi</h3><p>Periksa kembali, lalu konfirmasi. Suaramu tercatat rahasia.</p></div>
      </div>
      <p style="margin-top:22px"><a class="btn btn-outline" href="/panduan" data-link>Baca Panduan Lengkap</a></p>
    </div></section>`;
    if (canCount) runCountdown('cd', i.start_at, async () => { await refreshInfo(); renderHeader(); render(true); });
  }

  /* ---------------------------------------------------------- panduan */
  function viewGuide() {
    document.title = 'Panduan Memilih — IPM E-VOTING';
    const steps = [
      ['Siapkan NIS dan kode verifikasi', 'Panitia membagikan NIS/ID pemilih dan kode verifikasi pribadi. Jangan berikan kodemu kepada siapa pun.'],
      ['Buka website atau pindai QR Code', 'Buka alamat website yang diberikan panitia, atau pindai QR Code dengan kamera HP.'],
      ['Masuk dan verifikasi identitas', 'Isi NIS dan kode, lalu periksa apakah nama dan kelas yang tampil sudah benar. Jika bukan akunmu, tekan Keluar.'],
      ['Kenali pasangan calon', 'Buka menu Kandidat untuk membaca visi, misi, dan program kerja setiap pasangan calon.'],
      ['Ketuk foto pasangan pilihanmu', 'Pada halaman “Tentukan Pilihanmu”, ketuk foto pasangan calon. Foto akan diberi tanda hijau.'],
      ['Periksa dan konfirmasi', 'Pastikan pilihanmu benar, lalu tekan KONFIRMASI PILIHAN. Tekan KEMBALI jika ingin memilih pasangan lain.'],
      ['Selesai', 'Muncul tulisan “SUARA BERHASIL DIREKAM”. Suara hanya dapat diberikan satu kali dan tidak dapat diubah.'],
    ];
    $view.innerHTML = `<section class="section"><div class="wrap guide-list">
      <h2>Panduan Cara Memilih</h2><p class="sub">Ikuti langkah berikut untuk menggunakan hak pilihmu.</p>
      <div style="margin-top:34px">${steps.map(([t, d]) => `<div class="step"><h3>${esc(t)}</h3><p>${esc(d)}</p></div>`).join('')}</div>
      <div class="card" style="margin-top:10px"><h3 style="color:var(--g800)">Perlu diketahui</h3>
        <ul style="margin:0;padding-left:20px;color:var(--muted)">
          <li>Pemilihan bersifat <b>rahasia</b>: pilihanmu tidak dapat dihubungkan dengan namamu.</li>
          <li>Satu akun hanya memiliki <b>satu hak suara</b>.</li>
          <li>Lupa kode atau akun terkunci? Hubungi panitia untuk mendapatkan kode baru.</li>
          <li>Pemilihan hanya dapat dilakukan pada jadwal yang ditentukan panitia.</li></ul></div>
      <p style="margin-top:26px"><a class="btn btn-gold" href="/pilih" data-link>MULAI MEMILIH</a></p>
    </div></section>`;
  }

  /* ---------------------------------------------------------- kandidat */
  async function viewCandidates(token) {
    document.title = 'Kandidat — IPM E-VOTING';
    $view.innerHTML = '<div class="page-loading"><div class="spin"></div></div>';
    const list = await Api.get('/api/public/candidates');
    if (token !== renderId) return;
    $view.innerHTML = `<section class="section"><div class="wrap">
      <h2>Pasangan Calon Ketua dan Wakil Ketua IPM</h2>
      <p class="sub">Kenali visi, misi, dan program kerja setiap pasangan calon sebelum menentukan pilihan.</p>
      ${list.length ? `<div class="cand-grid">${list.map((c, k) => `
        <article class="cand" style="animation-delay:${k * 70}ms">
          <a class="photo" href="/kandidat/${c.id}" data-link aria-label="Lihat profil pasangan calon nomor ${c.number}">${photo(c)}<span class="badge-no">${c.number}</span></a>
          <div class="body">
            <div class="names">${esc(c.ketua_name)}<small>Calon Ketua</small></div>
            <div class="names">${esc(c.wakil_name)}<small>Calon Wakil Ketua</small></div>
            <div class="row"><a class="btn btn-green" href="/kandidat/${c.id}?tab=visi" data-link>Lihat Visi &amp; Misi</a>
              <a class="btn btn-outline" href="/kandidat/${c.id}?tab=profil" data-link>Lihat Profil</a></div>
          </div></article>`).join('')}</div>` : '<div class="empty">Data pasangan calon belum tersedia.</div>'}
    </div></section>`;
  }

  async function viewCandidate(token, m) {
    $view.innerHTML = '<div class="page-loading"><div class="spin"></div></div>';
    let c;
    try { c = await Api.get('/api/public/candidates/' + m[1]); } catch { c = null; }
    if (token !== renderId) return;
    if (!c) { $view.innerHTML = '<div class="state"><div class="ico">🔎</div><h1>Kandidat tidak ditemukan</h1><p><a href="/kandidat" data-link>Kembali ke daftar kandidat</a></p></div>'; return; }
    document.title = `Pasangan No. ${c.number} — IPM E-VOTING`;
    const person = (role, n, k, b) => `<div class="person"><small>${role}</small><b>${esc(n)}</b>${k ? `<span>Kelas ${esc(k)}</span>` : ''}${b ? `<p>${esc(b)}</p>` : ''}</div>`;
    const mission = lines(c.mission); const programs = lines(c.programs);
    $view.innerHTML = `<section class="section" style="padding-top:20px"><div class="wrap">
      <a class="back-link" href="/kandidat" data-link>← Semua kandidat</a>
      <div class="detail">
        <div class="bigphoto">${c.photo ? `<img src="${esc(c.photo)}" alt="Foto pasangan calon nomor ${c.number}">` : `<div class="ph" style="display:grid;place-items:center;height:100%;color:#fff;font:800 5rem var(--serif)">${esc(initials(c.ketua_name))}${esc(initials(c.wakil_name))}</div>`}</div>
        <div>
          <span class="pill light"><b style="color:var(--gold-d)">Nomor Urut ${c.number}</b></span>
          <h2 style="margin-top:12px">${esc(c.ketua_name)} &amp; ${esc(c.wakil_name)}</h2>
          <div class="pair" id="profil">${person('Calon Ketua IPM', c.ketua_name, c.ketua_class, c.ketua_bio)}${person('Calon Wakil Ketua IPM', c.wakil_name, c.wakil_class, c.wakil_bio)}</div>
          <div class="block" id="visi-misi"><h3>Visi</h3><p>${esc(c.vision) || '<span style="color:var(--muted)">Belum diisi.</span>'}</p></div>
          <div class="block"><h3>Misi</h3>${mission.length ? `<ol>${mission.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : '<p style="color:var(--muted)">Belum diisi.</p>'}</div>
          <div class="block"><h3>Program Kerja Unggulan</h3>${programs.length ? `<ul>${programs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p style="color:var(--muted)">Belum diisi.</p>'}</div>
          ${c.extra_info ? `<div class="block"><h3>Informasi Tambahan</h3><p>${esc(c.extra_info)}</p></div>` : ''}
          <a class="btn btn-gold" href="/pilih" data-link>MULAI MEMILIH</a>
        </div></div></div></section>`;
    const tab = new URLSearchParams(location.search).get('tab');
    const target = tab === 'visi' ? 'visi-misi' : tab === 'profil' ? 'profil' : null;
    if (target) setTimeout(() => { const el = document.getElementById(target); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 120);
  }

  /* ---------------------------------------------------------- masuk & verifikasi */
  function viewLogin() {
    document.title = 'Masuk — IPM E-VOTING';
    if (state.me.logged_in) return renderVerify();
    renderLoginForm();
  }

  function renderLoginForm(msg) {
    $view.innerHTML = `<div class="auth"><div class="card">
      <div class="lock-ico" aria-hidden="true">🔐</div>
      <h1>Masuk Pemilih</h1><p style="color:var(--muted);margin-top:0">Masukkan NIS dan kode verifikasi dari panitia.</p>
      <div id="loginMsg">${msg ? `<div class="alert err">${esc(msg)}</div>` : ''}</div>
      <form id="loginForm" autocomplete="off" novalidate>
        <div class="field"><label for="nis">NIS / ID Pemilih</label><input id="nis" name="nis" inputmode="text" autocapitalize="off" autocomplete="username" maxlength="30" required placeholder="Contoh: 2026001"></div>
        <div class="field"><label for="code">Kode Verifikasi</label><input id="code" name="code" type="password" autocomplete="current-password" maxlength="64" required placeholder="Kode dari panitia"></div>
        <div class="field"><label for="nm">Nama Lengkap</label><input id="nm" readonly tabindex="-1" placeholder="Terisi otomatis setelah verifikasi"></div>
        <div class="field"><label for="kl">Kelas</label><input id="kl" readonly tabindex="-1" placeholder="Terisi otomatis setelah verifikasi"></div>
        <button class="btn btn-green btn-block" id="loginBtn" type="submit">MASUK</button>
      </form>
      <p style="font-size:.85rem;color:var(--muted);margin:16px 0 0">Lupa kode? Hubungi panitia pemilihan.</p>
    </div></div>`;
    const form = document.getElementById('loginForm');
    form.onsubmit = async (e) => {
      e.preventDefault();
      const btn = document.getElementById('loginBtn');
      const nis = form.nis.value.trim(); const code = form.code.value.trim();
      if (!nis || !code) { document.getElementById('loginMsg').innerHTML = '<div class="alert err">Isi NIS/ID pemilih dan kode verifikasi.</div>'; return; }
      btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Memverifikasi…';
      try {
        const r = await Api.post('/api/auth/login', { nis, code });
        await Api.refreshCsrf();
        state.me = { logged_in: true, confirmed: false, voter: r.voter };
        renderHeader();
        renderVerify();
      } catch (err) {
        btn.disabled = false; btn.textContent = 'MASUK';
        document.getElementById('loginMsg').innerHTML = `<div class="alert err">${esc(err.message)}</div>`;
        form.code.value = '';
      }
    };
    setTimeout(() => document.getElementById('nis') && document.getElementById('nis').focus(), 60);
  }

  function renderVerify() {
    const v = state.me.voter;
    const next = sessionStorage.getItem('next') || '/pilih';
    if (v.has_voted) {
      $view.innerHTML = `<div class="auth"><div class="card verified-box"><div class="lock-ico" style="margin-inline:auto">✔</div>
        <h1>Hak Pilih Sudah Digunakan</h1><p style="color:var(--muted)">Halo, <b>${esc(v.name)}</b>. Anda sudah memberikan suara. Terima kasih!</p>
        <a class="btn btn-green btn-block" href="/" data-link>KEMBALI KE BERANDA</a>
        <p style="margin:14px 0 0"><button class="btn btn-sm btn-outline" id="lo">Keluar</button></p></div></div>`;
      document.getElementById('lo').onclick = logout; return;
    }
    $view.innerHTML = `<div class="auth"><div class="card verified-box">
      <svg class="check" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="29" fill="#e7f6ee" stroke="#2a9a6c" stroke-width="3"/><path d="m19 33 9 9 17-20" fill="none" stroke="#14573f" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>
      <h1>Identitas Terverifikasi</h1><p style="color:var(--muted);margin-top:0">Pastikan data berikut adalah milik Anda.</p>
      <div style="text-align:left">
        <div class="field"><label>NIS / ID Pemilih</label><input class="verified" readonly value="${esc(v.nis)}"></div>
        <div class="field"><label>Nama Lengkap</label><input class="verified" readonly value="${esc(v.name)}"></div>
        <div class="field"><label>Kelas</label><input class="verified" readonly value="${esc(v.class)}"></div>
      </div>
      <div id="cfMsg"></div>
      <button class="btn btn-green btn-block" id="cfBtn">YA, INI SAYA — LANJUTKAN</button>
      <p style="margin:14px 0 0"><button class="btn btn-sm btn-outline" id="lo">Bukan saya / Keluar</button></p>
    </div></div>`;
    document.getElementById('lo').onclick = logout;
    document.getElementById('cfBtn').onclick = async (e) => {
      e.currentTarget.disabled = true;
      try {
        await Api.post('/api/auth/confirm');
        state.me.confirmed = true;
        sessionStorage.removeItem('next');
        go(next === '/masuk' ? '/pilih' : next);
      } catch (err) {
        e.currentTarget.disabled = false;
        document.getElementById('cfMsg').innerHTML = `<div class="alert err">${esc(err.message)}</div>`;
      }
    };
  }

  /* ---------------------------------------------------------- voting */
  async function viewVote(token) {
    document.title = 'Tentukan Pilihanmu — IPM E-VOTING';
    $view.innerHTML = '<div class="page-loading"><div class="spin"></div></div>';
    await Promise.all([refreshInfo(), refreshMe()]);
    if (token !== renderId) return;
    renderHeader();
    const i = state.info;
    if (i.status === 'not_open') return stateDenied();
    if (i.status === 'closed') return stateClosed();
    if (!state.me.logged_in || !state.me.confirmed) { sessionStorage.setItem('next', '/pilih'); return go('/masuk', true); }
    if (state.me.voter.has_voted) return stateVoted();
    const list = await Api.get('/api/public/candidates');
    if (token !== renderId) return;
    if (!list.length) { $view.innerHTML = '<div class="state"><div class="ico">🗳️</div><h1>Belum ada kandidat</h1><p>Hubungi panitia pemilihan.</p></div>'; return; }
    // pantau perubahan status saat siswa sedang memilih
    every(async () => {
      if (submitting) return;
      try { await refreshInfo(); } catch { return; }
      if (state.info.status !== 'open') { toast('Pemilihan telah ditutup oleh panitia.', 'err'); render(true); }
    }, 20000);
    renderSelect(list, null);
  }

  function renderSelect(list, selectedId) {
    const v = state.me.voter;
    $view.innerHTML = `<div class="vote-page"><div class="wrap">
      <div class="vote-head"><h1>TENTUKAN PILIHANMU</h1>
        <p>Pilih pasangan calon Ketua dan Wakil Ketua IPM yang menurutmu paling tepat.</p>
        <span class="who">👤 ${esc(v.name)} · ${esc(v.class)}</span></div>
      <div class="vote-grid" role="group" aria-label="Daftar pasangan calon">${list.map((c, k) => `
        <div class="vote-card${c.id === selectedId ? ' selected' : ''}" role="button" tabindex="0" data-id="${c.id}" aria-label="Pilih pasangan calon nomor ${c.number}: ${esc(c.ketua_name)} dan ${esc(c.wakil_name)}" style="animation-delay:${k * 80}ms">
          <div class="photo">${photo(c)}<span class="tick" aria-hidden="true">✔</span>
            <a class="detail-link" href="/kandidat/${c.id}" data-link target="_self">Lihat profil</a></div>
          <div class="cap"><span class="no">No. ${c.number}</span>${namesHtml(c)}</div></div>`).join('')}</div>
      <p style="text-align:center;color:var(--muted);margin-top:26px;font-size:.9rem">Ketuk foto pasangan calon untuk memilih. Anda akan diminta mengonfirmasi sebelum suara disimpan.</p>
    </div></div>`;
    const cards = [...$view.querySelectorAll('.vote-card')];
    const choose = (card) => {
      cards.forEach((x) => x.classList.toggle('selected', x === card));
      const c = list.find((x) => x.id === Number(card.dataset.id));
      setTimeout(() => renderConfirm(list, c), 600);
    };
    cards.forEach((card) => {
      card.onclick = (e) => { if (e.target.closest('.detail-link')) return; choose(card); };
      card.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(card); } };
    });
    window.scrollTo({ top: 0 });
  }

  function renderConfirm(list, c) {
    $view.innerHTML = `<div class="vote-page"><div class="wrap">
      <div class="vote-head"><h1>KONFIRMASI PILIHAN</h1><p>Periksa kembali pilihanmu sebelum suara disimpan.</p></div>
      <div class="confirm">
        <div class="cphoto">${photo(c)}</div>
        <span class="badge-pill">Nomor Urut ${c.number}</span>
        <h2 style="margin-top:10px">${esc(c.ketua_name)}<br><span style="font-size:1rem;color:var(--muted);font-family:var(--font);font-weight:600">dan</span><br>${esc(c.wakil_name)}</h2>
        <p class="q">Apakah Anda yakin dengan pilihan Anda?</p>
        <p class="note">Setelah dikonfirmasi, suara bersifat rahasia dan tidak dapat diubah.</p>
        <div id="cMsg"></div>
        <div class="btns"><button class="btn btn-outline btn-back" id="backBtn">KEMBALI</button>
          <button class="btn btn-green" id="okBtn">KONFIRMASI PILIHAN</button></div>
      </div></div></div>`;
    window.scrollTo({ top: 0 });
    const ok = document.getElementById('okBtn'); const back = document.getElementById('backBtn');
    back.onclick = () => { if (!submitting) renderSelect(list, null); };
    ok.onclick = async () => {
      if (submitting) return; // cegah klik berulang
      submitting = true;
      ok.disabled = true; back.disabled = true;
      ok.innerHTML = '<span class="spin"></span> Merekam suara…';
      document.getElementById('cMsg').innerHTML = '';
      const started = Date.now();
      const wait = () => new Promise((r) => setTimeout(r, Math.max(0, 900 - (Date.now() - started))));
      try {
        await Api.post('/api/vote', { candidate_id: c.id });
        await wait();
        state.me.voter.has_voted = true;
        submitting = false;
        renderSuccess();
      } catch (err) {
        await wait();
        // Jika respons hilang (jaringan/500), periksa apakah suara sebenarnya sudah tercatat.
        if (err.network || (err.status && err.status >= 500)) {
          await refreshMe();
          if (state.me.logged_in && state.me.voter.has_voted) { submitting = false; return renderSuccess(); }
        }
        submitting = false;
        if (err.code === 'already_voted') { await refreshMe(); renderHeader(); return stateVoted(); }
        if (err.code === 'not_open') { await refreshInfo(); renderHeader(); return state.info.status === 'closed' ? stateClosed() : stateDenied(); }
        if (err.status === 401) { sessionStorage.setItem('next', '/pilih'); state.me = { logged_in: false }; renderHeader(); toast('Sesi berakhir. Silakan masuk kembali.', 'err'); return go('/masuk', true); }
        ok.disabled = false; back.disabled = false; ok.textContent = 'KONFIRMASI PILIHAN';
        document.getElementById('cMsg').innerHTML = `<div class="alert err">${esc(err.message)}</div>`;
      }
    };
  }

  function renderSuccess() {
    clearTimers();
    renderHeader();
    const conf = Array.from({ length: 28 }, (_, k) => `<i style="left:${Math.random() * 100}%;background:${['#c9a227', '#2a9a6c', '#e8cd6e', '#14573f'][k % 4]};animation-delay:${(Math.random() * 0.8).toFixed(2)}s"></i>`).join('');
    $view.innerHTML = `<div class="vote-page"><div class="wrap"><div class="success">
      <div class="confetti" aria-hidden="true">${conf}</div>
      <svg class="ok" viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="54" fill="#e7f6ee" stroke="#2a9a6c" stroke-width="6" stroke-linecap="round"/><path d="m36 62 17 17 32-37" fill="none" stroke="#14573f" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></svg>
      <h1>SUARA BERHASIL DIREKAM</h1>
      <p>Terima kasih telah menggunakan hak pilih Anda.</p>
      <button class="btn btn-gold" id="homeBtn">KEMBALI KE BERANDA</button>
      <p style="font-size:.8rem;margin:16px 0 0">Demi keamanan, sesi Anda akan diakhiri saat kembali ke beranda.</p>
    </div></div></div>`;
    window.scrollTo({ top: 0 });
    document.getElementById('homeBtn').onclick = async () => {
      try { await Api.post('/api/auth/logout'); await Api.refreshCsrf(); } catch { /* abaikan */ }
      state.me = { logged_in: false };
      go('/');
    };
  }

  function stateVoted() {
    $view.innerHTML = `<div class="state"><div class="ico">✅</div><h1>Anda Sudah Menggunakan Hak Pilih</h1>
      <p>Suara Anda sudah tercatat dan tidak dapat diubah atau dikirim ulang. Terima kasih telah berpartisipasi!</p>
      <p><a class="btn btn-green" href="/" data-link>KEMBALI KE BERANDA</a></p></div>`;
  }
  function stateDenied() {
    const i = state.info;
    const can = i.start_at && i.start_at > now();
    $view.innerHTML = `<div class="state"><div class="ico">🔒</div><h1>Akses Ditolak</h1>
      <p>Pemilihan belum dibuka. Silakan kembali pada waktu yang telah ditentukan panitia.</p>
      ${i.start_at ? `<p><b>Dibuka: ${esc(fmtDate(i.start_at))}</b></p>` : ''}
      ${can ? countdownHTML('cd2') : ''}
      <p><a class="btn btn-outline" href="/" data-link>Kembali ke Beranda</a></p></div>`;
    if (can) runCountdown('cd2', i.start_at, () => render(true));
    every(async () => { try { await refreshInfo(); } catch { return; } if (state.info.status === 'open') { toast('Pemilihan telah dibuka!'); render(true); } }, 10000);
  }
  function stateClosed() {
    const i = state.info;
    $view.innerHTML = `<div class="state"><div class="ico">🏁</div><h1>Pemilihan Telah Ditutup</h1>
      <p>Waktu pemilihan telah berakhir. Terima kasih kepada seluruh pemilih yang telah berpartisipasi.</p>
      <p>${i.results_published ? '<a class="btn btn-gold" href="/hasil" data-link>LIHAT HASIL PEMILIHAN</a>' : '<span class="pill light">Hasil akan diumumkan oleh panitia</span>'}</p></div>`;
  }

  /* ---------------------------------------------------------- hasil */
  let chartLib = null;
  function loadChart() {
    if (window.Chart) return Promise.resolve();
    if (!chartLib) chartLib = new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/vendor/chart.umd.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
    return chartLib;
  }
  const charts = [];

  async function viewResults(token) {
    document.title = 'Hasil Pemilihan — IPM E-VOTING';
    $view.innerHTML = '<div class="page-loading"><div class="spin"></div></div>';
    const draw = async (first) => {
      let r;
      try { r = await Api.get('/api/public/results'); } catch (err) {
        if (token !== renderId) return;
        const closed = err.data && err.data.status === 'closed';
        $view.innerHTML = `<div class="state"><div class="ico">${closed ? '📋' : '⏳'}</div><h1>Hasil Belum Tersedia</h1><p>${esc(err.message)}</p><p><a class="btn btn-outline" href="/" data-link>Kembali ke Beranda</a></p></div>`;
        return;
      }
      if (token !== renderId) return;
      renderResults(r, first);
    };
    await draw(true);
    every(() => draw(false), 20000);
  }

  async function renderResults(r, first) {
    const lead = r.candidates.filter((c) => c.leading);
    const win = !r.tie && lead.length === 1 && r.valid_votes > 0 ? lead[0] : null;
    charts.splice(0).forEach((c) => c.destroy());
    const stat = (n, l) => `<div class="stat"><div class="n">${n}</div><div class="l">${l}</div></div>`;
    $view.innerHTML = `<section class="section"><div class="wrap">
      <span class="pill light"><span class="dot" style="background:#f87171"></span>Pemilihan Telah Ditutup</span>
      <h2 style="margin-top:12px">Hasil Pemilihan Ketua dan Wakil Ketua IPM</h2>
      <p class="sub">${esc(r.info.school_name)} · Periode ${esc(r.info.period)}</p>
      <div class="stats">
        ${stat(num(r.registered), 'Pemilih terdaftar')}${stat(num(r.voted), 'Sudah memilih')}${stat(num(r.not_voted), 'Belum memilih')}
        ${stat(num(r.valid_votes), 'Total suara sah')}${stat(pct(r.participation), 'Partisipasi pemilih')}
      </div>
      ${win ? `<div class="winner"><div class="wph">${win.photo ? `<img src="${esc(win.photo)}" alt="">` : ''}</div><div><small>Pasangan Calon Terpilih · Nomor ${win.number}</small>
        <h2>${esc(win.ketua_name)} &amp; ${esc(win.wakil_name)}</h2><div>${num(win.votes)} suara · ${pct(win.percentage)}</div></div></div>`
        : r.tie ? '<div class="alert warn">Perolehan suara tertinggi sama. Keputusan selanjutnya mengikuti ketentuan panitia pemilihan.</div>' : ''}
      <div class="charts"><div class="card"><h3>Persentase Suara</h3><canvas id="pie" aria-label="Diagram lingkaran persentase suara"></canvas></div>
        <div class="card"><h3>Jumlah Suara</h3><canvas id="bar" aria-label="Diagram batang jumlah suara"></canvas></div></div>
      <h3 style="color:var(--g800)">Perolehan Suara per Pasangan Calon</h3>
      ${r.candidates.map((c) => `<div class="res-row${c.leading && r.valid_votes ? ' lead' : ''}"><div class="rph">${c.photo ? `<img src="${esc(c.photo)}" alt="">` : ''}</div>
        <div><div class="top"><span>No. ${c.number} · ${esc(c.ketua_name)} &amp; ${esc(c.wakil_name)}</span><span>${num(c.votes)} suara · ${pct(c.percentage)}</span></div>
        <div class="bar" role="progressbar" aria-valuenow="${c.percentage}" aria-valuemin="0" aria-valuemax="100"><i data-w="${c.percentage}"></i></div></div></div>`).join('')}
      <p style="color:var(--muted);font-size:.85rem;margin-top:14px">Persentase = (suara pasangan calon ÷ total suara sah) × 100%. Data diperbarui otomatis dari database.</p>
    </div></section>`;
    requestAnimationFrame(() => requestAnimationFrame(() => $view.querySelectorAll('.bar > i').forEach((el) => { el.style.width = el.dataset.w + '%'; })));
    try {
      await loadChart();
      const labels = r.candidates.map((c) => `No. ${c.number}`);
      const colors = r.candidates.map((_, k) => COLORS[k % COLORS.length]);
      const anim = first ? { duration: 900 } : false;
      charts.push(new Chart(document.getElementById('pie'), { type: 'pie', data: { labels, datasets: [{ data: r.candidates.map((c) => c.votes), backgroundColor: colors, borderColor: '#fff', borderWidth: 2 }] }, options: { animation: anim, plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { label: (ctx) => ` ${ctx.label}: ${ctx.raw} suara (${r.candidates[ctx.dataIndex].percentage}%)` } } } } }));
      charts.push(new Chart(document.getElementById('bar'), { type: 'bar', data: { labels, datasets: [{ label: 'Suara', data: r.candidates.map((c) => c.votes), backgroundColor: colors, borderRadius: 8 }] }, options: { animation: anim, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } } }));
    } catch { /* grafik gagal dimuat; tabel & progress bar tetap tampil */ }
  }

  /* ---------------------------------------------------------- router */
  const routes = [
    [/^\/$/, viewHome], [/^\/panduan$/, viewGuide], [/^\/kandidat$/, viewCandidates], [/^\/kandidat\/(\d+)$/, viewCandidate],
    [/^\/masuk$/, viewLogin], [/^\/pilih$/, viewVote], [/^\/hasil$/, viewResults],
  ];

  async function render() {
    const token = ++renderId;
    clearTimers();
    charts.splice(0).forEach((c) => c.destroy());
    submitting = false;
    $hdr.querySelector('#nav') && $hdr.querySelector('#nav').classList.remove('open');
    const path = location.pathname.replace(/\/+$/, '') || '/';
    const hit = routes.find(([re]) => re.test(path));
    try {
      if (!state.info) await Promise.all([refreshInfo(), refreshMe()]);
      renderHeader();
      if (!hit) { $view.innerHTML = '<div class="state"><div class="ico">🧭</div><h1>Halaman tidak ditemukan</h1><p><a href="/" data-link>Kembali ke beranda</a></p></div>'; return; }
      await hit[1](token, path.match(hit[0]));
      if (token === renderId && path !== '/pilih') window.scrollTo({ top: 0 });
    } catch (err) {
      if (token !== renderId) return;
      $view.innerHTML = `<div class="state"><div class="ico">⚠️</div><h1>Terjadi Kendala</h1><p>${esc(err.message)}</p><p><button class="btn btn-green" id="retry">Coba Lagi</button></p></div>`;
      document.getElementById('retry').onclick = () => { state.info = null; render(); };
    }
  }

  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-link]');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || a.target === '_blank') return;
    e.preventDefault();
    go(a.getAttribute('href'));
  });
  window.addEventListener('popstate', render);

  // Pemantauan status pemilihan (notifikasi saat dibuka/ditutup)
  setInterval(async () => {
    if (document.hidden) return;
    try {
      const prev = await refreshInfo();
      if (prev && prev !== state.info.status) {
        toast(state.info.status === 'open' ? 'Pemilihan telah dibuka. Silakan gunakan hak pilih Anda!' : state.info.status === 'closed' ? 'Pemilihan telah ditutup.' : 'Status pemilihan berubah: ' + STATUS[state.info.status]);
        renderHeader();
        if (!submitting && ['/', '/hasil'].includes(location.pathname)) render();
      }
    } catch { /* jaringan putus sementara */ }
  }, 15000);

  render();
})();
