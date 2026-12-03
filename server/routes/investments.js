/**
 * routes/investments.js – инвестиции.
 *
 * GET    /api/investments       → портфейл: позиции, общо, разпределение, най-добра/най-лоша
 * POST   /api/investments       { name, kind, quantity, buy_price, current_price?, rate?, buy_date }
 * PUT    /api/investments/:id   → промяна (най-често – нова текуща цена)
 * DELETE /api/investments/:id
 */

const { get, run } = require('../db');
const { HttpError } = require('../lib/router');
const v = require('../lib/validate');
const { portfolio, KINDS } = require('../smart/investments');
const { today } = require('../lib/dates');

function read(body, old = {}) {
  const b = { ...old, ...body };
  const kind = Object.keys(KINDS).includes(b.kind) ? b.kind : 'other';
  const num = (x, field, allowZero = false) => {
    const n = Number(String(x ?? '').replace(',', '.'));
    if (!Number.isFinite(n) || n < 0 || (!allowZero && n === 0) || n > 1e12) throw new HttpError(400, `${field}`);
    return n;
  };
  const opt = x => (x === null || x === undefined || x === '' ? null : num(x, 'Невалидна сума', true));
  const date = v.date(b.buy_date || today());
  if (date > today()) throw new HttpError(400, 'Невалидна дата');
  return {
    name: v.text(b.name, 80, 'Името', true),
    kind,
    quantity: num(b.quantity ?? 1, 'Невалидно количество'),
    buy_price: num(b.buy_price, 'Невалидна сума', true),
    current_price: opt(b.current_price),
    rate: opt(b.rate),
    buy_date: date,
    note: v.text(b.note || '', 200, 'Бележката'),
  };
}

module.exports = function (router) {
  router.get('/api/investments', (req, res, { user }) => portfolio(user.id), { auth: true });

  router.post('/api/investments', (req, res, { body, user }) => {
    const i = read(body);
    run(`INSERT INTO investments (user_id, name, kind, quantity, buy_price, current_price, rate, buy_date, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, user.id, i.name, i.kind, i.quantity, i.buy_price, i.current_price, i.rate, i.buy_date, i.note);
    return portfolio(user.id);
  }, { auth: true });

  router.put('/api/investments/:id', (req, res, { params, body, user }) => {
    const old = get('SELECT * FROM investments WHERE id = ? AND user_id = ?', v.id(params.id), user.id);
    if (!old) throw new HttpError(404, 'Не е намерено');
    const i = read(body, old);
    run(`UPDATE investments SET name = ?, kind = ?, quantity = ?, buy_price = ?, current_price = ?, rate = ?, buy_date = ?, note = ?
         WHERE id = ? AND user_id = ?`, i.name, i.kind, i.quantity, i.buy_price, i.current_price, i.rate, i.buy_date, i.note, old.id, user.id);
    return portfolio(user.id);
  }, { auth: true });

  router.delete('/api/investments/:id', (req, res, { params, user }) => {
    const info = run('DELETE FROM investments WHERE id = ? AND user_id = ?', v.id(params.id), user.id);
    if (!info.changes) throw new HttpError(404, 'Не е намерено');
    return portfolio(user.id);
  }, { auth: true });
};
