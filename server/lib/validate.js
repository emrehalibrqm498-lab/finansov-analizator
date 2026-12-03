/**
 * validate.js – проверка на данните от потребителя.
 * Никога не вярваме на данните от браузъра – проверяваме всичко на сървъра.
 */

const { HttpError } = require('./router');
const { isValidCategory } = require('../categories');
const { isValidDate } = require('./dates');
const { tr } = require('../i18n');

function amount(value, field = 'Сумата') {
  const n = Number(String(value ?? '').replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0 || n > 10_000_000) throw new HttpError(400, tr('{f} трябва да е положително число', { f: tr(field) }));
  return Math.round(n * 100) / 100;
}

function type(value) {
  if (value !== 'income' && value !== 'expense') throw new HttpError(400, tr('Типът трябва да е приход или разход'));
  return value;
}

function category(value, t) {
  if (!isValidCategory(value, t)) throw new HttpError(400, tr('Невалидна категория'));
  return value;
}

function date(value) {
  if (!isValidDate(value)) throw new HttpError(400, tr('Невалидна дата'));
  return value;
}

function text(value, max = 200, field = 'Текстът', required = false) {
  const s = String(value ?? '').trim();
  if (required && !s) throw new HttpError(400, tr('{f} е задължително поле', { f: tr(field) }));
  if (s.length > max) throw new HttpError(400, tr('{f} е твърде дълъг (макс. {m} знака)', { f: tr(field), m: max }));
  return s;
}

function intInRange(value, min, max, field) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, tr('{f} трябва да е между {a} и {b}', { f: tr(field), a: min, b: max }));
  return n;
}

function id(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, tr('Невалиден идентификатор'));
  return n;
}

module.exports = { amount, type, category, date, text, intInRange, id };
