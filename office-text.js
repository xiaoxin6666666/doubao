'use strict';
/* ═══════════════════════════════════════════════════════════════════════
   office-text.js —— 不装依赖，用 yauzl 读 Office 文件的文字
     .docx  → word/document.xml
     .xlsx  → xl/sharedStrings.xml + xl/worksheets/sheet*.xml
     .pptx  → ppt/slides/slide*.xml
     .doc/.xls/.ppt（老二进制格式）→ 尽力扫可见 ASCII/GBK 片段（不可靠，会提示）
   ═══════════════════════════════════════════════════════════════════════ */

const fs = require('fs');
const path = require('path');
const yauzl = require('yauzl');

function readZipEntry(zipPath, wantNames) {
  return new Promise((resolve) => {
    const out = {};
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return resolve(out);
      zip.readEntry();
      zip.on('entry', (entry) => {
        const name = String(entry.fileName || '');
        const hit = wantNames.some(w => (w instanceof RegExp ? w.test(name) : name === w));
        if (!hit || /\/$/.test(name)) { zip.readEntry(); return; }
        zip.openReadStream(entry, (e2, stream) => {
          if (e2 || !stream) { zip.readEntry(); return; }
          const chunks = [];
          stream.on('data', c => chunks.push(c));
          stream.on('end', () => {
            out[name] = Buffer.concat(chunks).toString('utf8');
            zip.readEntry();
          });
          stream.on('error', () => zip.readEntry());
        });
      });
      zip.on('end', () => { try { zip.close(); } catch (e) { } resolve(out); });
      zip.on('error', () => { try { zip.close(); } catch (e) { } resolve(out); });
    });
  });
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, '&');
}

/* docx：段落 → 换行，制表符保留 */
function docxToText(xml) {
  let s = String(xml || '');
  s = s.replace(/<w:tab[^>]*\/>/g, '\t');
  s = s.replace(/<w:br[^>]*\/>/g, '\n');
  s = s.replace(/<\/w:p>/g, '\n');
  s = s.replace(/<[^>]+>/g, '');
  return decodeEntities(s).replace(/\n{3,}/g, '\n\n').trim();
}

/* xlsx：共享字符串 + 第一张表 */
function xlsxToText(sharedXml, sheetXml) {
  const shared = [];
  if (sharedXml) {
    const re = /<si>([\s\S]*?)<\/si>/g;
    let m;
    while ((m = re.exec(sharedXml))) {
      shared.push(decodeEntities(m[1].replace(/<[^>]+>/g, '')));
    }
  }
  if (!sheetXml) return shared.join('\n');
  const lines = [];
  const rowRe = /<row[^>]*>([\s\S]*?)<\/row>/g;
  let rm;
  while ((rm = rowRe.exec(sheetXml))) {
    const cells = [];
    const blocks = rm[1].match(/<c\b[^>]*(?:\/>|>[\s\S]*?<\/c>)/g) || [];
    blocks.forEach(function (cb) {
      const t = (/\bt="([^"]+)"/.exec(cb) || [])[1] || '';
      const v = (/<v>([\s\S]*?)<\/v>/.exec(cb) || [])[1];
      const isTxt = (/<is>([\s\S]*?)<\/is>/.exec(cb) || [])[1];
      if (isTxt) { cells.push(decodeEntities(isTxt.replace(/<[^>]+>/g, ''))); return; }
      if (v === undefined) { cells.push(''); return; }
      cells.push(t === 's' ? (shared[Number(v)] || '') : decodeEntities(v));
    });
    if (cells.some(function (x) { return String(x).trim(); })) lines.push(cells.join(' | '));
  }
  return lines.join('\n');
}

/* pptx：每页一段 */
function pptxToText(entries) {
  const names = Object.keys(entries).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => Number((a.match(/slide(\d+)/) || [])[1] || 0) - Number((b.match(/slide(\d+)/) || [])[1] || 0));
  const out = [];
  names.forEach((n, i) => {
    let s = entries[n];
    s = s.replace(/<\/a:p>/g, '\n').replace(/<a:br[^>]*\/>/g, '\n').replace(/<[^>]+>/g, '');
    const txt = decodeEntities(s).replace(/\n{3,}/g, '\n\n').trim();
    if (txt) out.push('【第 ' + (i + 1) + ' 页】\n' + txt);
  });
  return out.join('\n\n');
}

/* 老二进制 doc/xls/ppt：尽力扫文本（.doc 里 UTF-16LE 中文常见） */
function legacyOfficeToText(buf) {
  const utf16 = buf.toString('utf16le').replace(/[^\u4e00-\u9fa5A-Za-z0-9，。、；：（）\-\s.]/g, ' ');
  const ascii = buf.toString('latin1').replace(/[^\x20-\x7E\u4e00-\u9fa5\s]/g, ' ');
  const pick = utf16.replace(/\s+/g, ' ').length > ascii.replace(/\s+/g, ' ').length ? utf16 : ascii;
  return pick.replace(/\s{2,}/g, ' ').trim().slice(0, 20000);
}

async function extractOfficeText(filePath) {
  const ext = String(path.extname(filePath) || '').toLowerCase();
  if (ext === '.docx') {
    const e = await readZipEntry(filePath, ['word/document.xml']);
    return { ok: true, text: docxToText(e['word/document.xml']) };
  }
  if (ext === '.xlsx') {
    const e = await readZipEntry(filePath, [/^xl\/sharedStrings\.xml$/, /^xl\/worksheets\/sheet1\.xml$/, /^xl\/worksheets\/sheet\d+\.xml$/]);
    const sheetKey = Object.keys(e).find(k => /worksheets\/sheet1\.xml$/.test(k)) || Object.keys(e).find(k => /worksheets\//.test(k));
    return { ok: true, text: xlsxToText(e['xl/sharedStrings.xml'], sheetKey ? e[sheetKey] : '') };
  }
  if (ext === '.pptx') {
    const e = await readZipEntry(filePath, [/^ppt\/slides\/slide\d+\.xml$/]);
    return { ok: true, text: pptxToText(e) };
  }
  if (ext === '.doc' || ext === '.xls' || ext === '.ppt') {
    const buf = fs.readFileSync(filePath);
    return { ok: true, text: legacyOfficeToText(buf), legacy: true };
  }
  return { ok: false, message: '不支持的类型：' + ext };
}

module.exports = { extractOfficeText, docxToText, xlsxToText, pptxToText };
