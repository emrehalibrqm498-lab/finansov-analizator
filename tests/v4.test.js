/**
 * Тестове за v4: внос от Excel, прогноза за 12 месеца, езици, смяна на парола.
 * Пускане: npm test
 */
process.env.DB_FILE = require('node:path').join(require('node:os').tmpdir(), `fina-test-v4-${process.pid}.db`);

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { parseSpreadsheet, parseCsv, excelDate, colIndex } = require('../server/smart/spreadsheet');
const { analyze, normalize, parseAmount, parseDate } = require('../server/smart/importer');
const { runWithLang, tr } = require('../server/i18n');

test('Excel: собственият .xlsx парсер чете примерното извлечение', () => {
  const buf = fs.readFileSync(path.join(__dirname, '../public/samples/primer-bankovo-izvlechenie.xlsx'));
  const { rows } = parseSpreadsheet(buf, 'x.xlsx');
  assert.deepStrictEqual(rows[4], ['Дата', 'Основание за плащане', 'Дебит', 'Кредит', 'Салдо']);
  assert.match(rows[5][0], /^\d{4}-\d{2}-\d{2}$/); // датите с формат се превръщат в ISO
  const a = analyze(rows);
  assert.strictEqual(a.headerIndex, 4);
  assert.strictEqual(a.mapping.date, 0);
  assert.strictEqual(a.mapping.description, 1);
  assert.strictEqual(a.mapping.debit, 2);
  assert.strictEqual(a.mapping.credit, 3);
});

test('Excel: помощни функции за колони и дати', () => {
  assert.strictEqual(colIndex('A'), 0);
  assert.strictEqual(colIndex('AB'), 27);
  assert.strictEqual(excelDate(46000), '2025-12-09');
});

test('CSV: разделител ; кавички и суми в лева', () => {
  const t = parseCsv('Дата;Описание;Сума (лв.)\n08.11.2026;"Кафе ""Наслада""";-5,40\n09.11.2026;Заплата;3 600,00\n');
  const a = analyze(t.rows);
  assert.strictEqual(a.bgn, true);
  assert.strictEqual(a.rows[0][1], 'Кафе "Наслада"');
  const items = normalize(a.rows, 0, { mapping: a.mapping, bgn: true });
  assert.strictEqual(items[0].type, 'expense');
  assert.strictEqual(items[0].amount, 2.76);
  assert.strictEqual(items[1].type, 'income');
  assert.strictEqual(items[1].category, 'salary');
});

test('Разчитане на суми и дати в различни формати', () => {
  assert.strictEqual(parseAmount('1 234,56'), 1234.56);
  assert.strictEqual(parseAmount('1.234,56 €'), 1234.56);
  assert.strictEqual(parseAmount('1,234.56'), 1234.56);
  assert.strictEqual(parseAmount('(45.00)'), -45);
  assert.strictEqual(parseAmount('-12.5'), -12.5);
  assert.strictEqual(parseDate('08.11.2026'), '2026-11-08');
  assert.strictEqual(parseDate('2026-11-08 14:22'), '2026-11-08');
  assert.strictEqual(parseDate('31.02.2026'), null);
});

test('Езици: преводи и формат на сумите според заявката', () => {
  assert.strictEqual(tr('Невалидна дата'), 'Невалидна дата');
  runWithLang('en', () => {
    assert.strictEqual(tr('Невалидна дата'), 'Invalid date');
    assert.strictEqual(tr('преди {n} дни', { n: 3 }), '3 days ago');
    assert.strictEqual(require('../server/categories').getCategory('food').label, 'Groceries');
  });
  runWithLang('de', () => assert.strictEqual(tr('Невалидна дата'), 'Ungültiges Datum'));
});

test('Бързо въвеждане разбира английски и немски', () => {
  const { parseQuickText } = require('../server/smart/quickParse');
  assert.strictEqual(parseQuickText('coffee 3.50 yesterday').amount, 3.5);
  assert.strictEqual(parseQuickText('Benzin 60 vor 3 Tagen').amount, 60);
  assert.strictEqual(parseQuickText('+250 salary').type, 'income');
});

test('Прогноза месец по месец (симулатор) и смяна на парола', () => {
  const { seed } = require('../server/seed');
  const { forecastYear } = require('../server/smart/forecast');
  const { changePassword, checkCredentials } = require('../server/lib/auth');
  const uid = seed();
  const year = forecastYear(uid);
  assert.strictEqual(year.length, 12);
  const saved = year.map(m => m.saved);
  assert.ok(new Set(saved.map(Math.round)).size > 3, 'месеците се различават (има сезонност)');

  assert.strictEqual(changePassword(uid, 'грешна', 'nova-parola'), false);
  assert.strictEqual(changePassword(uid, 'demo1234', 'nova-parola'), true);
  assert.ok(checkCredentials('demo', 'nova-parola'));
  assert.strictEqual(checkCredentials('demo', 'demo1234'), null);
});
