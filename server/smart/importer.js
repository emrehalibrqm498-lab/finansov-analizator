/**
 * importer.js – внос на записи от таблица (банково извлечение, собствен Excel).
 *
 * Стъпки:
 *  1. findHeader   – кой ред е заглавният (банките често имат няколко реда
 *                    с име на банката, период и т.н. преди таблицата).
 *  2. guessMapping – по имената на колоните познаваме коя е датата, сумата,
 *                    описанието (на български, английски и немски) и
 *                    проверяваме съдържанието – ако в колоната има дати,
 *                    тя е колоната за дата, дори да се казва странно.
 *  3. normalize    – всеки ред → { date, amount, type, description, category }.
 *                    Категорията се предлага от умния категоризатор.
 *                    Редове, които вече ги има в базата (същата дата, сума и
 *                    описание), се маркират като дубликати и не се внасят.
 */

const { all } = require('../db');
const { isValidDate, today } = require('../lib/dates');
const { suggestCategory } = require('./categorizer');
const { isValidCategory, CATEGORIES } = require('../categories');

const { bgnTo } = require('../lib/rates');
const round2 = x => Math.round(x * 100) / 100;

/* Ключови думи в заглавията на колоните (малки букви). */
const HEADER_WORDS = {
  date: ['дата', 'date', 'datum', 'вальор', 'booking', 'buchung', 'valuta', 'день', 'day', 'tag'],
  description: ['описание', 'основание', 'description', 'details', 'detail', 'text', 'verwendungszweck', 'beschreibung',
    'контрагент', 'получател', 'наредител', 'merchant', 'payee', 'name', 'бележка', 'note', 'notiz', 'empfänger', 'reference', 'име'],
  amount: ['сума', 'amount', 'betrag', 'стойност', 'value', 'wert', 'сумa', 'eur', 'лв', 'bgn'],
  debit: ['дебит', 'debit', 'разход', 'out', 'withdrawal', 'soll', 'belastung', 'ausgabe', 'paid out'],
  credit: ['кредит', 'credit', 'приход', 'deposit', 'haben', 'gutschrift', 'einnahme', 'постъпление', 'paid in'],
  type: ['тип', 'type', 'вид', 'д/к', 'd/c', 'typ', 'art'],
  category: ['категория', 'category', 'kategorie'],
};

const cellText = v => String(v ?? '').trim();

/** Съдържа ли текстът думата? Кратките думи (до 3 букви) – само като цяла дума. */
function hasWord(text, w) {
  if (w.length > 3) return text.includes(w);
  return new RegExp(`(^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}($|[^\\p{L}])`, 'u').test(text);
}
const isEmptyRow = r => !r || r.every(c => cellText(c) === '');

/* ---------------- Разчитане на стойности ---------------- */

/** Число от текст: "1 234,56", "-12.50", "12,50 лв.", "(45.00)", "1.234,56 €". */
function parseAmount(v) {
  if (typeof v === 'number') return v;
  let s = cellText(v);
  if (!s) return null;
  const negative = /^\(.*\)$/.test(s) || /^-|-\s*$|^−/.test(s);
  s = s.replace(/[^\d.,]/g, '');
  if (!s) return null;
  const lastComma = s.lastIndexOf(','), lastDot = s.lastIndexOf('.');
  if (lastComma > -1 && lastDot > -1) {
    // И двете: последният е десетичният разделител.
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lastComma > -1) {
    // Само запетая: "12,50" е десетична, "1,234" (3 цифри след нея) – хиляди.
    s = /,\d{3}$/.test(s) && s.split(',').length > 2 ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if ((s.match(/\./g) || []).length > 1) {
    s = s.replace(/\./g, ''); // "1.234.567"
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

/** Дата от текст или Excel число → 'YYYY-MM-DD' (или null). */
function parseDate(v) {
  if (typeof v === 'number') {
    if (v > 20000 && v < 80000) { // Excel сериен номер без формат за дата
      const d = new Date(Math.round((v - 25569) * 86400000));
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    }
    return null;
  }
  const s = cellText(v);
  let m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/.exec(s);           // 2026-11-08
  let y, mo, d;
  if (m) [, y, mo, d] = m;
  else if ((m = /^(\d{1,2})[-./](\d{1,2})[-./](\d{2,4})/.exec(s))) { // 08.11.2026, 08/11/26
    [, d, mo, y] = m;
    if (y.length === 2) y = `20${y}`;
  } else return null;
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isValidDate(iso) ? iso : null;
}

/* ---------------- Заглавие и колони ---------------- */

/** Кой от първите 15 реда е заглавният? Този с най-много познати думи. */
function findHeader(rows) {
  let best = { index: -1, score: 0 };
  rows.slice(0, 15).forEach((r, i) => {
    if (isEmptyRow(r)) return;
    let score = 0;
    for (const c of r) {
      const text = cellText(c).toLowerCase();
      if (!text || typeof c === 'number') continue;
      if (Object.values(HEADER_WORDS).some(words => words.some(w => hasWord(text, w)))) score++;
    }
    if (score > best.score) best = { index: i, score };
  });
  return best.score >= 2 ? best.index : -1;
}

/**
 * Познава коя колона какво е. Връща { date, description, amount, debit, credit, type, category }
 * с номер на колона или -1.
 */
function guessMapping(headers, dataRows) {
  const n = Math.max(headers.length, ...dataRows.slice(0, 30).map(r => r.length));
  const map = { date: -1, description: -1, amount: -1, debit: -1, credit: -1, type: -1, category: -1 };
  const used = new Set();
  const sample = dataRows.slice(0, 30);

  // 1) По имената на колоните (по-точните думи първо).
  for (const field of ['debit', 'credit', 'date', 'category', 'type', 'amount', 'description']) {
    for (let c = 0; c < n; c++) {
      if (used.has(c)) continue;
      const h = cellText(headers[c]).toLowerCase();
      if (h && HEADER_WORDS[field].some(w => hasWord(h, w))) { map[field] = c; used.add(c); break; }
    }
  }

  // 2) По съдържанието: колона, в която почти всичко е дата / число / текст.
  const ratio = (c, test) => {
    const vals = sample.map(r => r[c]).filter(x => cellText(x) !== '');
    return vals.length ? vals.filter(test).length / vals.length : 0;
  };
  if (map.date < 0) {
    for (let c = 0; c < n; c++) if (!used.has(c) && ratio(c, x => parseDate(x)) > 0.8) { map.date = c; used.add(c); break; }
  }
  if (map.amount < 0 && map.debit < 0) {
    for (let c = 0; c < n; c++) {
      if (!used.has(c) && ratio(c, x => parseAmount(x) !== null && !parseDate(x)) > 0.8) { map.amount = c; used.add(c); break; }
    }
  }
  if (map.description < 0) {
    // Най-дългият среден текст сред останалите колони.
    let best = -1, bestLen = 0;
    for (let c = 0; c < n; c++) {
      if (used.has(c)) continue;
      const texts = sample.map(r => r[c]).filter(x => typeof x === 'string' && x.trim() && parseAmount(x) === null);
      const avg = texts.reduce((s, x) => s + x.length, 0) / (texts.length || 1);
      if (texts.length >= sample.length * 0.5 && avg > bestLen) { best = c; bestLen = avg; }
    }
    map.description = best;
  }
  return map;
}

/** Има ли признаци, че сумите са в лева (по заглавията или текста)? */
function looksLikeBgn(headers, dataRows) {
  const text = [...headers, ...dataRows.slice(0, 10).flat()].map(cellText).join(' ').toLowerCase();
  return (hasWord(text, 'лв') || hasWord(text, 'bgn') || text.includes('лева')) && !(text.includes('€') || hasWord(text, 'eur') || text.includes('евро'));
}

/** Анализира суровата таблица: заглавие, колони и примерни данни. */
function analyze(rows) {
  const headerIndex = findHeader(rows);
  const headers = headerIndex >= 0 ? rows[headerIndex].map(cellText) : [];
  const dataRows = rows.slice(headerIndex + 1).filter(r => !isEmptyRow(r));
  const width = Math.max(headers.length, ...dataRows.slice(0, 50).map(r => r.length), 0);
  const columns = Array.from({ length: width }, (_, i) => headers[i] || `${String.fromCharCode(65 + (i % 26))}`);
  return {
    headerIndex,
    columns,
    rows: dataRows.slice(0, 2000).map(r => Array.from({ length: width }, (_, i) => r[i] ?? '')),
    totalRows: dataRows.length,
    mapping: guessMapping(headers, dataRows),
    bgn: looksLikeBgn(headers, dataRows),
  };
}

/* ---------------- Превръщане в записи ---------------- */

/** Текст в колона "тип" → 'income' / 'expense' / null. */
function parseType(v) {
  const s = cellText(v).toLowerCase();
  if (!s) return null;
  if (/^(к|c|cr|h|haben|кредит|credit|приход|income|einnahme|gutschrift|in)\b/.test(s)) return 'income';
  if (/^(д|d|dr|s|soll|дебит|debit|разход|expense|ausgabe|belastung|out)\b/.test(s)) return 'expense';
  return null;
}

/** Категория от колона (име на български/английски/немски или id). */
function matchCategory(v, type) {
  const s = cellText(v).toLowerCase();
  if (!s) return null;
  const found = CATEGORIES.find(c => c.type === type && (c.id === s || c.bg.toLowerCase() === s || c.label.toLowerCase() === s));
  return found ? found.id : null;
}

/**
 * Превръща редовете в записи.
 * opts: { mapping, bgn: true/false (сумите са в лева), signMeansIncome: true (+ = приход) }
 */
function normalize(rows, userId, opts) {
  const m = opts.mapping || {};
  const col = (r, k) => (m[k] >= 0 ? r[m[k]] : '');
  const existing = new Set(all('SELECT date, amount, description FROM transactions WHERE user_id = ?', userId)
    .map(t => `${t.date}|${t.amount.toFixed(2)}|${t.description.trim().toLowerCase()}`));
  const out = [];

  rows.forEach((r, i) => {
    const item = { row: i, ok: true, problem: null };
    item.date = parseDate(col(r, 'date'));

    let amount = null, type = null;
    if (m.debit >= 0 || m.credit >= 0) {
      const debit = parseAmount(col(r, 'debit'));
      const credit = parseAmount(col(r, 'credit'));
      if (debit) { amount = Math.abs(debit); type = 'expense'; }
      else if (credit) { amount = Math.abs(credit); type = 'income'; }
    } else {
      const a = parseAmount(col(r, 'amount'));
      if (a !== null && a !== 0) {
        amount = Math.abs(a);
        type = parseType(col(r, 'type')) || (a < 0 ? 'expense' : opts.positiveIsIncome === false ? 'expense' : 'income');
      }
    }
    if (amount !== null && opts.bgn) amount = bgnTo(amount, require('../i18n').currentCurrency());
    item.amount = amount !== null ? round2(amount) : null;
    item.type = type || 'expense';
    item.description = cellText(col(r, 'description')).replace(/\s+/g, ' ').slice(0, 200);

    if (!item.date) { item.ok = false; item.problem = 'date'; }
    else if (item.date > today()) { item.ok = false; item.problem = 'future'; }
    else if (!item.amount || item.amount <= 0 || item.amount > 10_000_000) { item.ok = false; item.problem = 'amount'; }

    // Категория: от колоната, ако има; иначе умният категоризатор.
    const fromColumn = matchCategory(col(r, 'category'), item.type);
    if (fromColumn) { item.category = fromColumn; item.confidence = 1; }
    else {
      const s = suggestCategory(item.description, item.type, userId);
      item.category = isValidCategory(s.category, item.type) ? s.category : (item.type === 'income' ? 'other_income' : 'other');
      item.confidence = s.confidence || 0;
    }

    if (item.ok) {
      const key = `${item.date}|${item.amount.toFixed(2)}|${item.description.toLowerCase()}`;
      // Само спрямо базата: две еднакви плащания в един ден във файла са възможни.
      if (existing.has(key)) { item.ok = false; item.problem = 'duplicate'; }
    }
    out.push(item);
  });
  return out;
}

/**
 * Записва избраните редове. Проверява всичко отново (не вярваме на браузъра)
 * и ги маркира с номер на вноса, за да може вносът да се отмени.
 */
function commitItems(userId, items) {
  const crypto = require('node:crypto');
  const v = require('../lib/validate');
  const { run, transaction } = require('../db');
  const { learn } = require('./categorizer');
  const clean = items.slice(0, 2000).map(it => {
    const type = v.type(it.type);
    return { type, amount: v.amount(it.amount), category: v.category(it.category, type), description: v.text(it.description, 200, 'Описанието'), date: v.date(it.date) };
  });
  const batch = crypto.randomBytes(6).toString('hex');
  transaction(() => {
    for (const t of clean) {
      run(`INSERT INTO transactions (user_id, type, amount, category, description, date, source, import_batch)
           VALUES (?, ?, ?, ?, ?, ?, 'manual', ?)`, userId, t.type, t.amount, t.category, t.description, t.date, batch);
      if (t.description) learn(userId, t.description, t.category); // категоризаторът се учи и от вноса
    }
  });
  return { imported: clean.length, batch };
}

module.exports = { commitItems, analyze, normalize, parseAmount, parseDate, findHeader, guessMapping, parseType };
