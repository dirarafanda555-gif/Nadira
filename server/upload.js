'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const cfg = require('./config');

const memory = multer.memoryStorage();

function wrap(mw) {
  return (req, res, next) => {
    mw(req, res, (err) => {
      if (!err) return next();
      const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Ukuran berkas terlalu besar.' : 'Gagal mengunggah berkas.';
      res.status(400).json({ error: msg });
    });
  };
}

/** Unggahan gambar (maks 3 MB). Jenis berkas diperiksa dari isi (magic bytes), bukan dari nama/ekstensi. */
const imageUpload = (field) => wrap(multer({ storage: memory, limits: { fileSize: 3 * 1024 * 1024, files: 1 } }).single(field));
/** Unggahan CSV/XLSX (maks 2 MB). */
const sheetUpload = (field) => wrap(multer({ storage: memory, limits: { fileSize: 2 * 1024 * 1024, files: 1 } }).single(field));

function detectImageExt(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

/** Simpan gambar dengan nama acak. Mengembalikan nama berkas atau melempar Error. */
function saveImage(buf) {
  const ext = detectImageExt(buf);
  if (!ext) throw new Error('Berkas harus berupa gambar JPG, PNG, atau WebP.');
  const name = `${crypto.randomBytes(14).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(cfg.UPLOAD_DIR, name), buf, { mode: 0o644 });
  return name;
}

function removeUpload(name) {
  if (!name || !/^[a-f0-9]+\.(jpg|png|webp)$/.test(name)) return; // hanya berkas unggahan sendiri
  try { fs.unlinkSync(path.join(cfg.UPLOAD_DIR, name)); } catch { /* abaikan */ }
}

module.exports = { imageUpload, sheetUpload, saveImage, removeUpload };
