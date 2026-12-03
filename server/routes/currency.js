/**
 * routes/currency.js – валута на потребителя.
 *
 * GET /api/currency            → { currency, currencies, rates, date, live }
 * PUT /api/currency            { currency, convert } → сменя валутата;
 *                                при convert: true превръща ВСИЧКИ суми по курса на ЕЦБ
 */

const { run, transaction } = require('../db');
const { HttpError } = require('../lib/router');
const { CURRENCIES, getRates } = require('../lib/rates');

module.exports = function (router) {
  router.get('/api/currency', async (req, res, { user }) => {
    const r = await getRates();
    const rates = Object.fromEntries(CURRENCIES.map(c => [c, r.rates[c]]));
    return { currency: user.currency, currencies: CURRENCIES, rates, date: r.date, live: r.live };
  }, { auth: true });

  router.put('/api/currency', async (req, res, { body, user }) => {
    const next = String(body.currency || '').toUpperCase();
    if (!CURRENCIES.includes(next)) throw new HttpError(400, 'Непозната валута');
    if (next === user.currency) return { currency: next, factor: 1 };
    const r = await getRates();
    // Колко от новата валута струва 1 единица от старата.
    const factor = body.convert ? (r.rates[next] || 1) / (r.rates[user.currency] || 1) : 1;
    transaction(() => {
      if (body.convert) {
        const m = `ROUND(? * %s, 2)`;
        run(`UPDATE transactions SET amount = ${m.replace('%s', 'amount')} WHERE user_id = ?`, factor, user.id);
        run(`UPDATE recurring SET amount = ${m.replace('%s', 'amount')} WHERE user_id = ?`, factor, user.id);
        run(`UPDATE budgets SET monthly_limit = ${m.replace('%s', 'monthly_limit')} WHERE user_id = ?`, factor, user.id);
        run(`UPDATE goals SET target_amount = ${m.replace('%s', 'target_amount')}, saved_amount = ${m.replace('%s', 'saved_amount')} WHERE user_id = ?`, factor, factor, user.id);
        run(`UPDATE investments SET buy_price = ROUND(? * buy_price, 6), current_price = ROUND(? * current_price, 6) WHERE user_id = ?`, factor, factor, user.id);
      }
      run('UPDATE users SET currency = ? WHERE id = ?', next, user.id);
    });
    return { currency: next, factor: Math.round(factor * 1e6) / 1e6 };
  }, { auth: true });
};
