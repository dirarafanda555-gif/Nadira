'use strict';
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');

const TZ = process.env.TIMEZONE || 'Asia/Jakarta';
const fmt = (ms) => (ms ? new Date(ms).toLocaleString('id-ID', { timeZone: TZ, dateStyle: 'long', timeStyle: 'short' }) : '-');
const STATUS = { not_open: 'Belum Dibuka', open: 'Sedang Berlangsung', closed: 'Telah Ditutup' };

async function resultsXlsx(res, { info, status, tally, classes }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'IPM E-VOTING';
  const s = wb.addWorksheet('Ringkasan');
  s.columns = [{ width: 34 }, { width: 40 }];
  const rows = [
    ['Laporan Hasil Pemilihan', info.name], ['Sekolah', info.school_name], ['Periode', info.period],
    ['Status', STATUS[status]], ['Jadwal mulai', fmt(info.start_at)], ['Jadwal selesai', fmt(info.end_at)],
    ['Dibuat pada', fmt(Date.now())], [],
    ['Total pemilih terdaftar', tally.registered], ['Sudah memilih', tally.voted], ['Belum memilih', tally.not_voted],
    ['Suara sah', tally.valid_votes], ['Suara tidak sah', tally.invalid_votes], ['Partisipasi (%)', tally.participation],
  ];
  rows.forEach((r) => s.addRow(r));
  s.getColumn(1).font = { bold: true };

  const h = wb.addWorksheet('Hasil Pasangan Calon');
  h.columns = [
    { header: 'No. Urut', key: 'number', width: 10 }, { header: 'Calon Ketua', key: 'k', width: 30 },
    { header: 'Calon Wakil Ketua', key: 'w', width: 30 }, { header: 'Jumlah Suara', key: 'v', width: 14 },
    { header: 'Persentase (%)', key: 'p', width: 15 },
  ];
  h.getRow(1).font = { bold: true };
  tally.candidates.forEach((c) => h.addRow({ number: c.number, k: c.ketua_name, w: c.wakil_name, v: c.votes, p: c.percentage }));
  h.addRow({});
  h.addRow({ k: 'Total suara sah', v: tally.valid_votes, p: tally.valid_votes ? 100 : 0 }).font = { bold: true };

  const k = wb.addWorksheet('Partisipasi per Kelas');
  k.columns = [
    { header: 'Kelas', key: 'kelas', width: 12 }, { header: 'Terdaftar', key: 'total', width: 12 },
    { header: 'Sudah Memilih', key: 'voted', width: 16 }, { header: 'Partisipasi (%)', key: 'p', width: 16 },
  ];
  k.getRow(1).font = { bold: true };
  classes.forEach((c) => k.addRow({ kelas: c.kelas, total: c.total, voted: c.voted, p: c.total ? Math.round((c.voted / c.total) * 10000) / 100 : 0 }));

  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', 'attachment; filename="hasil-pemilihan-ipm.xlsx"');
  await wb.xlsx.write(res);
  res.end();
}

function resultsPdf(res, { info, status, tally, classes }) {
  const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: 'Laporan Hasil Pemilihan IPM', Author: 'IPM E-VOTING' } });
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', 'attachment; filename="hasil-pemilihan-ipm.pdf"');
  doc.pipe(res);
  const GREEN = '#0b3d2e'; const GOLD = '#b8901f'; const GREY = '#555555';
  const W = doc.page.width - 100;

  doc.rect(0, 0, doc.page.width, 8).fill(GREEN);
  doc.fillColor(GREEN).font('Helvetica-Bold').fontSize(16).text('LAPORAN HASIL PEMILIHAN', 50, 40, { align: 'center' });
  doc.fontSize(13).text('KETUA DAN WAKIL KETUA IPM', { align: 'center' });
  doc.moveDown(0.3).fillColor(GREY).font('Helvetica').fontSize(10)
    .text(`${info.school_name}  |  Periode ${info.period}`, { align: 'center' })
    .text(`Status: ${STATUS[status]}  |  Dibuat: ${fmt(Date.now())}`, { align: 'center' });
  doc.moveTo(50, doc.y + 8).lineTo(50 + W, doc.y + 8).strokeColor(GOLD).lineWidth(1.5).stroke();
  doc.moveDown(1.5);

  const kv = (k, v) => {
    const y = doc.y;
    doc.font('Helvetica').fillColor(GREY).fontSize(10).text(k, 50, y, { width: 220 });
    doc.font('Helvetica-Bold').fillColor('#000').text(String(v), 270, y);
  };
  doc.font('Helvetica-Bold').fillColor(GREEN).fontSize(12).text('Statistik Umum', 50);
  doc.moveDown(0.4);
  kv('Total pemilih terdaftar', tally.registered);
  kv('Sudah memilih', tally.voted);
  kv('Belum memilih', tally.not_voted);
  kv('Suara sah', tally.valid_votes);
  kv('Suara tidak sah', tally.invalid_votes);
  kv('Partisipasi pemilih', `${tally.participation}%`);
  doc.moveDown(1);

  doc.font('Helvetica-Bold').fillColor(GREEN).fontSize(12).text('Perolehan Suara', 50);
  doc.moveDown(0.4);
  let y = doc.y;
  const cols = [50, 95, 275, 430, 490];
  doc.rect(50, y, W, 20).fill(GREEN);
  doc.fillColor('#fff').fontSize(9.5).font('Helvetica-Bold');
  ['No', 'Calon Ketua', 'Calon Wakil Ketua', 'Suara', '%'].forEach((t, i) => doc.text(t, cols[i] + 4, y + 6, { width: 170 }));
  y += 20;
  tally.candidates.forEach((c, i) => {
    if (i % 2 === 0) doc.rect(50, y, W, 20).fill('#f1f5f2');
    doc.fillColor('#000').font(c.leading && tally.valid_votes ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5);
    doc.text(String(c.number), cols[0] + 4, y + 6, { width: 40 });
    doc.text(c.ketua_name, cols[1] + 4, y + 6, { width: 175, lineBreak: false, ellipsis: true });
    doc.text(c.wakil_name, cols[2] + 4, y + 6, { width: 150, lineBreak: false, ellipsis: true });
    doc.text(String(c.votes), cols[3] + 4, y + 6, { width: 55 });
    doc.text(`${c.percentage}%`, cols[4] + 4, y + 6, { width: 55 });
    y += 20;
  });
  doc.y = y + 14;

  // Diagram batang sederhana
  doc.font('Helvetica-Bold').fillColor(GREEN).fontSize(12).text('Diagram Persentase', 50, doc.y);
  doc.moveDown(0.4);
  y = doc.y;
  tally.candidates.forEach((c) => {
    doc.font('Helvetica').fontSize(9).fillColor('#000').text(`No. ${c.number}`, 50, y + 3, { width: 45 });
    doc.rect(100, y, 330, 14).fill('#e6ece8');
    if (c.percentage > 0) doc.rect(100, y, (330 * c.percentage) / 100, 14).fill(GREEN);
    doc.fillColor('#000').text(`${c.percentage}%  (${c.votes})`, 438, y + 3, { width: 100 });
    y += 22;
  });
  doc.y = y + 10;

  if (classes.length) {
    if (doc.y > 640) doc.addPage();
    doc.font('Helvetica-Bold').fillColor(GREEN).fontSize(12).text('Partisipasi per Kelas', 50, doc.y);
    doc.moveDown(0.4);
    y = doc.y;
    doc.rect(50, y, W, 18).fill(GREEN);
    doc.fillColor('#fff').fontSize(9.5);
    ['Kelas', 'Terdaftar', 'Sudah Memilih', 'Partisipasi'].forEach((t, i) => doc.text(t, [54, 160, 260, 400][i], y + 5));
    y += 18;
    classes.forEach((c, i) => {
      if (y > 760) { doc.addPage(); y = 60; }
      if (i % 2 === 0) doc.rect(50, y, W, 17).fill('#f1f5f2');
      doc.fillColor('#000').font('Helvetica').fontSize(9.5);
      doc.text(c.kelas, 54, y + 4); doc.text(String(c.total), 160, y + 4); doc.text(String(c.voted), 260, y + 4);
      doc.text(`${c.total ? Math.round((c.voted / c.total) * 10000) / 100 : 0}%`, 400, y + 4);
      y += 17;
    });
    doc.y = y + 20;
  }

  if (doc.y > 660) doc.addPage();
  const sy = Math.max(doc.y + 10, 0);
  doc.fillColor('#000').font('Helvetica').fontSize(10);
  doc.text('Ketua Panitia', 70, sy, { width: 180, align: 'center' });
  doc.text('Saksi / Pembina', 330, sy, { width: 180, align: 'center' });
  doc.moveTo(80, sy + 70).lineTo(240, sy + 70).strokeColor('#000').lineWidth(0.6).stroke();
  doc.moveTo(340, sy + 70).lineTo(500, sy + 70).stroke();
  doc.fontSize(8).fillColor(GREY).text('Dokumen ini dihasilkan otomatis oleh sistem IPM E-VOTING dari data suara yang tersimpan.', 50, sy + 100, { width: W, align: 'center' });
  doc.end();
}

module.exports = { resultsXlsx, resultsPdf, fmt };
