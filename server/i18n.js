/**
 * i18n.js – преводи на текстовете от сървъра (български, английски, немски).
 *
 * Как работи:
 *  - Браузърът изпраща избрания език в заглавката X-Lang.
 *  - Рутерът пуска всяка заявка в AsyncLocalStorage с този език. Така всяка
 *    функция (съвети, отчет, грешки…) може да извика tr() и да получи текста
 *    на правилния език, без да подаваме езика като параметър навсякъде.
 *  - Ключът е самият български текст; ако няма превод, остава българският.
 *  - Параметри: tr('Остават {n} дни', { n: 5 }).
 */

const { AsyncLocalStorage } = require('node:async_hooks');

const LANGS = ['bg', 'en', 'de'];
const DICTS = { en: require('./locales/en'), de: require('./locales/de') };
const store = new AsyncLocalStorage();

/** Текущият език на заявката ('bg', ако извикваме извън заявка, напр. в seed). */
function currentLang() {
  return store.getStore()?.lang || 'bg';
}

function fill(text, params) {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (m, k) => (params[k] !== undefined ? params[k] : m));
}

/** Превежда български текст на езика на текущата заявка. */
function tr(bg, params) {
  const lang = currentLang();
  const text = lang === 'bg' ? bg : (DICTS[lang][bg] ?? bg);
  return fill(text, params);
}

/** Езикът на заявката: X-Lang → бисквитка fa_lang → bg. */
function langFromRequest(req) {
  const fromHeader = String(req.headers['x-lang'] || '').toLowerCase();
  if (LANGS.includes(fromHeader)) return fromHeader;
  const cookie = /(?:^|;\s*)fa_lang=(\w+)/.exec(req.headers.cookie || '');
  if (cookie && LANGS.includes(cookie[1])) return cookie[1];
  return 'bg';
}

const LOCALES = { bg: 'bg-BG', en: 'en-GB', de: 'de-DE' };
/** Сума в евро според езика: "12,50 €" (bg, de) или "€12.50" (en). */
function fmtEur(x) {
  return new Intl.NumberFormat(LOCALES[currentLang()], { style: 'currency', currency: currentCurrency(), currencyDisplay: 'narrowSymbol' }).format(x || 0);
}
/** Валутата на текущия потребител (задава се от рутера след вход). */
function currentCurrency() { return store.getStore()?.currency || 'EUR'; }
function setCurrency(c) { const s = store.getStore(); if (s) s.currency = c || 'EUR'; }
/** Десетично число според езика: 7,8 или 7.8 */
function fmtNum(x, digits = 1) {
  return new Intl.NumberFormat(LOCALES[currentLang()], { maximumFractionDigits: digits }).format(x);
}

/** Изпълнява fn с даден език (използва се от рутера). */
function runWithLang(lang, fn) {
  return store.run({ lang }, fn);
}

module.exports = { tr, fmtEur, fmtNum, currentCurrency, setCurrency, currentLang, langFromRequest, runWithLang, LANGS };
