/**
 * spreadsheet.js – четене на Excel (.xlsx) и CSV файлове БЕЗ външни библиотеки.
 *
 * Как е устроен един .xlsx файл:
 *   Това е ZIP архив с XML файлове вътре:
 *     xl/workbook.xml          – списък на листовете
 *     xl/_rels/workbook.xml.rels – кой лист в кой файл е
 *     xl/worksheets/sheet1.xml – клетките на листа
 *     xl/sharedStrings.xml     – всички текстове (клетките пазят само номер)
 *     xl/styles.xml            – форматите (по тях разбираме кои числа са дати)
 *
 * 1) ZIP: четем "централната директория" в края на файла, намираме всеки
 *    файл и го разархивираме с вградения zlib (алгоритъм DEFLATE).
 * 2) XML: парсваме с регулярни изрази – структурата на тези файлове е
 *    проста и строго определена от стандарта Office Open XML (ECMA-376).
 * 3) Датите в Excel са числа – брой дни от 30.12.1899. Ако клетката е с
 *    формат за дата, превръщаме числото в 'YYYY-MM-DD'.
 *
 * CSV: откриваме разделителя (; , или табулация) и поддържаме кавички.
 */

const zlib = require('node:zlib');

/* ===================== ZIP ===================== */

/** Връща Map: име на файл → Buffer със съдържанието му. */
function readZip(buf) {
  // Краят на централната директория (EOCD) – търсим подписа отзад напред.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16); // начало на централната директория
  const files = new Map();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip');
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    // Локалната заглавка има своя дължина на името и допълнителните полета.
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(start, start + compSize);
    files.set(name, { method, raw });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return {
    has: name => files.has(name),
    text(name) {
      const f = files.get(name);
      if (!f) return null;
      const data = f.method === 0 ? f.raw : f.method === 8 ? zlib.inflateRawSync(f.raw) : null;
      if (!data) throw new Error('unsupported compression');
      return data.toString('utf8');
    },
  };
}

/* ===================== XLSX ===================== */

const decodeXml = s => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&amp;/g, '&');

/** Всички <t>…</t> в даден XML фрагмент, слепени (за "богат" текст с няколко части). */
const allText = xml => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => decodeXml(m[1])).join('');

/** 'AB' → 27 (номер на колона, от 0). */
function colIndex(letters) {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Excel сериен номер → 'YYYY-MM-DD'. Excel брои дните от 30.12.1899. */
function excelDate(serial) {
  const ms = Math.round((serial - 25569) * 86400 * 1000); // 25569 = дни между 1899-12-30 и 1970-01-01
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/** Кои стилове (по номер) са формат за дата. */
function dateStyles(stylesXml) {
  if (!stylesXml) return new Set();
  const custom = {};
  for (const m of stylesXml.matchAll(/<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)) custom[m[1]] = decodeXml(m[2]);
  const isDate = id => {
    const n = Number(id);
    if ((n >= 14 && n <= 22) || (n >= 45 && n <= 47)) return true; // вградените формати за дата/час
    const code = custom[id];
    if (!code) return false;
    // Махаме текста в кавички и [цветове], после търсим d, m, y.
    const clean = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
    return /[dy]/i.test(clean) || /m{3,}/i.test(clean);
  };
  const out = new Set();
  const xfs = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml);
  if (xfs) {
    [...xfs[1].matchAll(/<xf\b([^>]*)\/?>/g)].forEach((m, i) => {
      const id = /numFmtId="(\d+)"/.exec(m[1])?.[1];
      if (id && isDate(id)) out.add(i);
    });
  }
  return out;
}

/** Намира файла на първия лист (по workbook.xml и връзките му). */
function firstSheetPath(zip) {
  const wb = zip.text('xl/workbook.xml') || '';
  const rels = zip.text('xl/_rels/workbook.xml.rels') || '';
  const sheets = [...wb.matchAll(/<sheet\b([^>]*)\/?>/g)].map(m => ({
    name: decodeXml(/name="([^"]*)"/.exec(m[1])?.[1] || ''),
    rid: /r:id="([^"]*)"/.exec(m[1])?.[1],
  }));
  for (const s of sheets) {
    const rel = new RegExp(`<Relationship\\b[^>]*Id="${s.rid}"[^>]*>`).exec(rels)?.[0];
    let target = rel && /Target="([^"]*)"/.exec(rel)?.[1];
    if (target) {
      target = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
      if (zip.has(target)) return { path: target, name: s.name, count: sheets.length };
    }
  }
  return { path: 'xl/worksheets/sheet1.xml', name: 'Sheet1', count: sheets.length || 1 };
}

/** Парсва .xlsx → { rows: [[…], …], sheet } */
function parseXlsx(buf) {
  const zip = readZip(buf);
  const shared = [];
  const ss = zip.text('xl/sharedStrings.xml');
  if (ss) for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(allText(m[1]));
  const dates = dateStyles(zip.text('xl/styles.xml'));
  const sheet = firstSheetPath(zip);
  const xml = zip.text(sheet.path);
  if (!xml) throw new Error('no sheet');

  const rows = [];
  for (const rm of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rowNum = Number(/\br="(\d+)"/.exec(rm[1])?.[1] || rows.length + 1) - 1;
    const row = [];
    for (const cm of (rm[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1];
      const col = ref ? colIndex(ref) : row.length;
      const t = /\bt="(\w+)"/.exec(attrs)?.[1];
      const s = Number(/\bs="(\d+)"/.exec(attrs)?.[1] || -1);
      const inner = cm[2] || '';
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let value = '';
      if (t === 's') value = shared[Number(v)] ?? '';
      else if (t === 'inlineStr') value = allText(inner);
      else if (t === 'str' || t === 'e') value = v !== undefined ? decodeXml(v) : '';
      else if (t === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
      else if (v !== undefined) {
        const num = Number(v);
        value = dates.has(s) && num > 0 && num < 2958466 ? excelDate(num) : num;
      }
      row[col] = value;
    }
    rows[rowNum] = Array.from(row, x => x ?? '');
  }
  return { rows: Array.from(rows, r => r || []), sheet: sheet.name, sheetCount: sheet.count };
}

/* ===================== CSV ===================== */

/** Парсва CSV текст (разделител ; , или табулация, полета в кавички). */
function parseCsv(text) {
  text = text.replace(/^﻿/, ''); // BOM от Excel
  const firstLines = text.split(/\r?\n/).slice(0, 5).join('\n');
  const count = ch => (firstLines.match(new RegExp(ch === '\t' ? '\\t' : `\\${ch}`, 'g')) || []).length;
  const sep = [';', ',', '\t'].sort((a, b) => count(b) - count(a))[0];

  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === sep) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return { rows, sheet: 'CSV', sheetCount: 1 };
}

/** Разпознава формата по съдържанието (ZIP започва с "PK"). */
function parseSpreadsheet(buf, filename = '') {
  if (buf[0] === 0x50 && buf[1] === 0x4b) return parseXlsx(buf);
  if (/\.xls$/i.test(filename) || (buf[0] === 0xd0 && buf[1] === 0xcf)) {
    const err = new Error('old xls');
    err.code = 'OLD_XLS';
    throw err;
  }
  // Текст: опитваме UTF-8; ако има "счупени" знаци – Windows-1251 (стари български CSV).
  let text = buf.toString('utf8');
  if (text.includes('�')) text = new TextDecoder('windows-1251').decode(buf);
  return parseCsv(text);
}

module.exports = { parseSpreadsheet, parseXlsx, parseCsv, readZip, excelDate, colIndex };
