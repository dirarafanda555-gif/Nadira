/* Pembantu bersama (siswa & admin): permintaan API dengan token CSRF, escape HTML, format tanggal. */
(function () {
  'use strict';
  let csrf = null;
  let csrfPromise = null;

  async function getCsrf(force) {
    if (csrf && !force) return csrf;
    if (!csrfPromise || force) {
      csrfPromise = fetch('/api/csrf', { credentials: 'same-origin', cache: 'no-store' })
        .then((r) => r.json()).then((d) => { csrf = d.token; return csrf; })
        .finally(() => { csrfPromise = null; });
    }
    return csrfPromise;
  }

  async function api(method, url, body, retry) {
    const opts = { method, credentials: 'same-origin', headers: {}, cache: 'no-store' };
    if (method !== 'GET') opts.headers['x-csrf-token'] = await getCsrf();
    if (body instanceof FormData) opts.body = body;
    else if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    let res;
    try { res = await fetch(url, opts); } catch (e) {
      const err = new Error('Tidak dapat terhubung ke server. Periksa koneksi internet Anda.'); err.network = true; throw err;
    }
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json().catch(() => ({})) : null;
    if (res.status === 403 && data && /keamanan tidak valid/i.test(data.error || '') && !retry) {
      await getCsrf(true);
      return api(method, url, body, true);
    }
    if (!res.ok) {
      const err = new Error((data && data.error) || 'Terjadi kesalahan.');
      err.status = res.status; err.code = data && data.code; err.data = data; throw err;
    }
    return data;
  }

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const lines = (t) => String(t || '').split(/\r?\n/).map((s) => s.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean);
  const fmtDate = (ms, opt) => (ms ? new Date(ms).toLocaleString('id-ID', opt || { dateStyle: 'full', timeStyle: 'short' }) : '-');
  const num = (n) => Number(n || 0).toLocaleString('id-ID');
  const pct = (n) => `${Number(n || 0).toLocaleString('id-ID', { maximumFractionDigits: 2 })}%`;

  window.Api = {
    get: (u) => api('GET', u),
    post: (u, b) => api('POST', u, b === undefined ? {} : b),
    put: (u, b) => api('PUT', u, b),
    del: (u) => api('DELETE', u),
    refreshCsrf: () => getCsrf(true),
    esc, lines, fmtDate, num, pct,
  };
})();
