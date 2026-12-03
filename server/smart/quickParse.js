/**
 * quickParse.js – бързо въвеждане на естествен език.
 *
 * Потребителят пише едно изречение, а програмата извлича от него данните:
 *   "кафе 3,50 вчера"               → разход 3,50 €, вчера, Заведения
 *   "Лидл 42.80"                    → разход 42,80 €, днес, Храна
 *   "+250 хонорар за сайт 15.11"    → приход 250 €, 15.11, Допълнителни
 *   "получих заплата 1850"          → приход 1850 €, днес, Заплата
 *   "бензин 60 преди 3 дни"         → разход 60 €, преди 3 дни, Транспорт
 *
 * Как работи (правила + регулярни изрази):
 *  1. Дата: "днес", "вчера", "завчера"/"онзи ден", "преди N дни",
 *     дни от седмицата ("в понеделник" = последният понеделник), дд.мм(.гггг).
 *  2. Сума: първото число (с точка или запетая), по избор с €/eur/евро.
 *  3. Тип: приход, ако започва с "+" или има думи като "заплата", "получих"...
 *  4. Описание: остатъкът от текста без датата и сумата.
 *  5. Категория: от категоризатора (ключови думи + обучение).
 *
 * Разбира и английски и немски думи: today/heute, yesterday/gestern,
 * "3 days ago" / "vor 3 Tagen", дни от седмицата, salary/Gehalt…
 * Етикетът на датата се връща на езика на потребителя (tr).
 */

const { suggestCategory } = require('./categorizer');
const { isValidDate, pad } = require('../lib/dates');
const { tr } = require('../i18n');

const INCOME_WORDS = ['заплата', 'получих', 'приход', 'хонорар', 'стипендия', 'бонус', 'аванс', 'продадох', 'върнаха', 'подариха',
  'salary', 'income', 'received', 'refund', 'bonus', 'gehalt', 'lohn', 'einnahme', 'erhalten', 'rückzahlung'];
// Дни от седмицата (0 = неделя) на трите езика.
const WEEKDAYS = ['неделя', 'понеделник', 'вторник', 'сряда', 'четвъртък', 'петък', 'събота'];
const WEEKDAYS_EN = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WEEKDAYS_DE = ['sonntag', 'montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag'];

const fmt = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return fmt(d); };

function parseQuickText(input) {
  let text = ` ${String(input || '').trim()} `;
  const lower = () => text.toLowerCase();
  let date = daysAgo(0);
  let dateLabel = tr('днес');
  let dated = false; // дали в текста изрично има дата

  // ---- 1) Дата ----
  const rules = [
    [/\s(днес|today|heute)\s/i, () => [daysAgo(0), tr('днес')]],
    [/\s(завчера|онзи ден|vorgestern)\s/i, () => [daysAgo(2), tr('завчера')]],
    [/\s(вчера|yesterday|gestern)\s/i, () => [daysAgo(1), tr('вчера')]],
    [/\s(преди\s+(\d{1,2})\s+дн[иея]+)\s/i, m => [daysAgo(Number(m[2])), tr('преди {n} дни', { n: m[2] })]],
    [/\s((\d{1,2})\s+days?\s+ago)\s/i, m => [daysAgo(Number(m[2])), tr('преди {n} дни', { n: m[2] })]],
    [/\s(vor\s+(\d{1,2})\s+tag(?:en)?)\s/i, m => [daysAgo(Number(m[2])), tr('преди {n} дни', { n: m[2] })]],
  ];
  let matched = false;
  for (const [re, fn] of rules) {
    const m = text.match(re);
    if (m) { [date, dateLabel] = fn(m); text = text.replace(m[1], ' '); matched = true; dated = true; break; }
  }
  if (!matched) {
    // "в понеделник" → последният понеделник (ако е днес – днес)
    for (const names of [WEEKDAYS, WEEKDAYS_EN, WEEKDAYS_DE]) {
      const wd = names.findIndex(w => lower().includes(w));
      if (wd < 0) continue;
      const diff = (new Date().getDay() - wd + 7) % 7;
      date = daysAgo(diff);
      dateLabel = tr(WEEKDAYS[wd]);
      text = text.replace(new RegExp(`\\s(в\\s+|във\\s+|on\\s+|am\\s+)?${names[wd]}`, 'i'), ' ');
      matched = true;
      dated = true;
      break;
    }
  }
  if (!matched) {
    // 15.11 или 15.11.2026 (точката трябва да е последвана от месец 01–12)
    const m = text.match(/\s(\d{1,2})[./](\d{1,2})(?:[./](\d{4}))?(?=\s)/);
    if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12 && Number(m[1]) <= 31) {
      const year = m[3] || String(new Date().getFullYear());
      const candidate = `${year}-${pad(m[2])}-${pad(m[1])}`;
      if (isValidDate(candidate)) {
        date = candidate;
        dateLabel = `${pad(m[1])}.${pad(m[2])}.${year}`;
        text = text.replace(m[0], ' ');
        dated = true;
      }
    }
  }

  // ---- 2) Тип ----
  let type = 'expense';
  if (/^\s*\+/.test(text) || INCOME_WORDS.some(w => lower().includes(w))) type = 'income';
  text = text.replace(/^\s*[+-]/, ' ');

  // ---- 3) Сума ----
  let amount = null;
  const am = text.match(/(\d+(?:[.,]\d{1,2})?)\s*(€|eur|евро|лв\.?)?(?=\s|$)/i);
  if (am) {
    amount = Number(am[1].replace(',', '.'));
    text = text.replace(am[0], ' ');
  }

  // ---- 4) Описание ----
  const description = text.replace(/\s+/g, ' ').replace(/^\s*(за|на|от|for|für)\s+/i, '').trim();
  const clean = description.charAt(0).toUpperCase() + description.slice(1);

  return { type, amount, date, dateLabel, dated, description: clean };
}

/** Анализира текста и добавя предложение за категория. */
function quickParse(input, userId) {
  const p = parseQuickText(input);
  const suggestion = suggestCategory(p.description, p.type, userId);
  return { ...p, category: suggestion.category, confidence: suggestion.confidence, reason: suggestion.reason, valid: p.amount > 0 };
}

module.exports = { quickParse, parseQuickText };
