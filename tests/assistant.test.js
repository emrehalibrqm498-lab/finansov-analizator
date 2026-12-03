/**
 * Тестове на AI асистента: разбиране на езика, записване, въпроси, Excel.
 */
process.env.DB_FILE = require('node:path').join(require('node:os').tmpdir(), `fina-test-as-${process.pid}.db`);

const test = require('node:test');
const assert = require('node:assert');
const nlu = require('../server/smart/assistant/nlu');
const { runWithLang } = require('../server/i18n');

test('Асистент: разпознава намерението на 3 езика', () => {
  const cases = {
    'кафе 3,50 и обяд 12 вчера': 'add',
    'Колко похарчих за храна миналия месец?': 'spent',
    'How much did I spend on groceries last week?': 'spent',
    'Wie viel habe ich diesen Monat ausgegeben?': 'spent',
    'Къде мога да спестя?': 'advice',
    'Wo kann ich sparen?': 'advice',
    'дай ми план за следващия месец': 'plan',
    'отчет за октомври': 'report',
    'отмени последния': 'undo',
    'сложи лимит 150 за заведения': 'setLimit',
    'искам да спестя 1000 за лаптоп до юни': 'createGoal',
    'Да си купя ли телефон за 800?': 'afford',
    'Здравей': 'greet',
    'чао': 'bye',
  };
  for (const [text, intent] of Object.entries(cases)) assert.strictEqual(nlu.detectIntent(nlu.normalize(text)), intent, text);
});

test('Асистент: език на съобщението и числа с думи', () => {
  assert.strictEqual(nlu.detectLang('Wie viel habe ich ausgegeben?', 'bg'), 'de');
  assert.strictEqual(nlu.detectLang('how much did I spend', 'bg'), 'en');
  assert.strictEqual(nlu.detectLang('кафе 3', 'en'), 'bg');
  assert.match(nlu.normalize('кафе три евро и петдесет'), /3,50/);
  assert.deepStrictEqual(nlu.splitItems('кафе 3,50 и обяд 12'), ['кафе 3,50', 'обяд 12']);
});

test('Асистент: записва няколко разхода, отговаря и отменя', () => {
  const { seed } = require('../server/seed');
  const engine = require('../server/smart/assistant/engine');
  const uid = seed();
  const ctx = { settings: { name: 'Ема', gender: 'female' }, username: 'demo' };
  const r = engine.respond(uid, 'кафе 3,50 и обяд 12 вчера', ctx);
  assert.strictEqual(r.intent, 'add');
  const added = r.cards[0].items;
  assert.strictEqual(added.length, 2);
  assert.strictEqual(added[0].amount, 3.5);
  assert.strictEqual(added[1].category, 'restaurants');
  assert.strictEqual(added[0].date, added[1].date); // „вчера“ важи и за двата

  const lv = engine.respond(uid, 'получих 300 лева хонорар', ctx);
  assert.strictEqual(lv.cards[0].items[0].type, 'income');
  assert.strictEqual(lv.cards[0].items[0].amount, 153.39); // лева → евро

  const en = runWithLang('en', () => engine.respond(uid, 'How much did I spend this month?', ctx));
  assert.match(en.text, /Your spending this month is/);
  const de = runWithLang('de', () => engine.respond(uid, 'Wo kann ich sparen?', ctx));
  assert.match(de.text, /Das ist mir aufgefallen/);

  const plan = engine.respond(uid, 'план за следващия месец', ctx);
  assert.strictEqual(plan.cards[0].type, 'plan');
  const u = engine.respond(uid, 'отмени последния', ctx);
  assert.strictEqual(u.intent, 'undo');
});

test('Excel: създаденият .xlsx се чете обратно', () => {
  const { buildXlsx } = require('../server/smart/xlsxWriter');
  const { parseXlsx } = require('../server/smart/spreadsheet');
  const buf = buildXlsx([{ name: 'Записи', columns: [{ header: 'Дата', type: 'date' }, { header: 'Описание' }, { header: 'Сума', type: 'number' }],
    rows: [['2026-11-08', 'Кафе <Наслада> & co', -3.5]] }]);
  const { rows } = parseXlsx(buf);
  assert.deepStrictEqual(rows[1], ['2026-11-08', 'Кафе <Наслада> & co', -3.5]);
});
