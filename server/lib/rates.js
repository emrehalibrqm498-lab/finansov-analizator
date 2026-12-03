/**
 * rates.js – валутни курсове спрямо еврото.
 *
 * Взимаме официалните курсове на Европейската централна банка през безплатното
 * API Frankfurter и ги пазим 12 часа. Ако няма интернет, ползваме приблизителни
 * курсове, вградени тук, за да работи приложението винаги.
 *
 * BGN не се предлага: от 2026 г. в България валутата е евро, а левът се ползва
 * само за превръщане на стари суми по фиксирания курс 1,95583.
 */

const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'PLN', 'CZK', 'RON', 'HUF', 'TRY', 'SEK', 'NOK', 'DKK', 'JPY', 'CAD', 'AUD'];

// Приблизителни курсове (1 EUR = …) – само ако няма връзка с ЕЦБ.
const FALLBACK = { EUR: 1, USD: 1.16, GBP: 0.87, CHF: 0.93, PLN: 4.25, CZK: 24.4, RON: 5.08, HUF: 390, TRY: 48.5, SEK: 11, NOK: 11.7, DKK: 7.46, JPY: 175, CAD: 1.62, AUD: 1.77 };
const BGN_RATE = 1.95583;

let cache = { rates: FALLBACK, date: null, live: false, at: 0 };

async function fetchJson(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(String(res.status));
    return await res.json();
  } finally { clearTimeout(timer); }
}

/** Курсовете (1 EUR = …). Обновява ги, ако са по-стари от 12 часа. */
async function getRates() {
  if (cache.live && Date.now() - cache.at < 12 * 3600 * 1000) return cache;
  for (const url of ['https://api.frankfurter.dev/v1/latest?base=EUR', 'https://api.frankfurter.app/latest?from=EUR']) {
    try {
      const data = await fetchJson(url);
      if (data?.rates?.USD) {
        cache = { rates: { EUR: 1, ...data.rates }, date: data.date, live: true, at: Date.now() };
        return cache;
      }
    } catch { /* пробваме следващия адрес */ }
  }
  return cache; // вградените приблизителни курсове
}

/** Синхронно – последните известни курсове (за места, където не може да се чака). */
const rateOf = code => cache.rates[code] || FALLBACK[code] || 1;

/** Сума в лева → във валутата на потребителя. */
const bgnTo = (amount, currency = 'EUR') => (amount / BGN_RATE) * rateOf(currency);

module.exports = { CURRENCIES, getRates, rateOf, bgnTo, BGN_RATE };
