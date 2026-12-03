/**
 * Тестове за v6: инвестиции, сложна лихва, валути.
 */
process.env.DB_FILE = require('node:path').join(require('node:os').tmpdir(), `fina-test-v6-${process.pid}.db`);

const test = require('node:test');
const assert = require('node:assert');
const { runWithLang, setCurrency, fmtEur } = require('../server/i18n');

test('Инвестиции: стойност, печалба, разпределение и депозит със сложна лихва', () => {
  const { seed } = require('../server/seed');
  const { portfolio, enrich } = require('../server/smart/investments');
  const uid = seed();
  const p = portfolio(uid);
  assert.strictEqual(p.items.length, 5);
  assert.ok(p.total.value > p.total.cost);
  assert.strictEqual(p.allocation.reduce((s, a) => s + a.share, 0) >= 98, true);
  // Депозит 1000 при 10% за точно 1 година → 1100
  const d = new Date(); d.setFullYear(d.getFullYear() - 1);
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const dep = enrich({ kind: 'deposit', quantity: 1, buy_price: 1000, current_price: null, rate: 10, buy_date: iso });
  assert.ok(Math.abs(dep.value - 1100) < 1, String(dep.value));
});

test('Валута: сумите се форматират във валутата на потребителя', () => {
  runWithLang('en', () => {
    setCurrency('USD');
    assert.strictEqual(fmtEur(12.5), '$12.50');
  });
  runWithLang('bg', () => assert.match(fmtEur(12.5), /12,50\s€/));
  const { bgnTo } = require('../server/lib/rates');
  assert.strictEqual(Math.round(bgnTo(195.583, 'EUR') * 100) / 100, 100);
});

test('Асистент: разбира въпрос за инвестиции', () => {
  const nlu = require('../server/smart/assistant/nlu');
  assert.strictEqual(nlu.detectIntent(nlu.normalize('как вървят инвестициите ми?')), 'invest');
  assert.strictEqual(nlu.detectIntent(nlu.normalize('How is my portfolio doing?')), 'invest');
});
