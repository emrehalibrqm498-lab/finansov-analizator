/**
 * report.js – месечен отчет („историята на месеца“).
 *
 * Обобщава месеца в няколко лесни за четене факта:
 *  - приходи, разходи, спестено и сравнение с предишния месец;
 *  - трите най-големи категории и техния дял;
 *  - най-големият единичен разход;
 *  - най-честото място (по описание) – напр. „Лидл: 11 пъти, 312 €“;
 *  - в кой ден от седмицата се харчи най-много;
 *  - средно на ден.
 */

const { all, get } = require('../db');
const { getCategory } = require('../categories');
const { addMonths, daysInMonth, currentMonth, today, monthLabel } = require('../lib/dates');
const { tr } = require('../i18n');

const round2 = x => Math.round(x * 100) / 100;
// Функция, а не константа – имената зависят от езика на заявката.
const WEEKDAYS = () => [tr('Пон'), tr('Вт'), tr('Ср'), tr('Чет'), tr('Пет'), tr('Съб'), tr('Нед')];

function monthlyReport(userId, month) {
  const prev = addMonths(month, -1);
  const totals = m => get(`SELECT
      COALESCE(SUM(CASE WHEN type='income' THEN amount END),0) AS income,
      COALESCE(SUM(CASE WHEN type='expense' THEN amount END),0) AS expenses,
      COUNT(*) AS n
    FROM transactions WHERE user_id = ? AND substr(date,1,7) = ?`, userId, m);
  const cur = totals(month);
  const before = totals(prev);

  const cats = all(`SELECT category, SUM(amount) AS total, COUNT(*) AS n FROM transactions
     WHERE user_id = ? AND type='expense' AND substr(date,1,7) = ? GROUP BY category ORDER BY total DESC`, userId, month);
  const topCategories = cats.slice(0, 5).map(c => ({
    category: c.category, label: getCategory(c.category)?.label, color: getCategory(c.category)?.color, icon: getCategory(c.category)?.icon,
    total: round2(c.total), share: cur.expenses ? Math.round(c.total / cur.expenses * 100) : 0, count: c.n,
  }));

  const biggest = get(`SELECT description, amount, category, date FROM transactions
     WHERE user_id = ? AND type='expense' AND source != 'recurring' AND substr(date,1,7) = ? ORDER BY amount DESC LIMIT 1`, userId, month);

  const favourite = get(`SELECT description, COUNT(*) AS n, SUM(amount) AS total FROM transactions
     WHERE user_id = ? AND type='expense' AND source != 'recurring' AND description != '' AND substr(date,1,7) = ?
     GROUP BY lower(description) ORDER BY n DESC, total DESC LIMIT 1`, userId, month);

  // Разходи по дни от седмицата (понеделник = 0)
  const byDay = all(`SELECT date, SUM(amount) AS total FROM transactions
     WHERE user_id = ? AND type='expense' AND source != 'recurring' AND substr(date,1,7) = ? GROUP BY date`, userId, month);
  const weekday = Array(7).fill(0);
  for (const d of byDay) {
    const wd = (new Date(d.date + 'T12:00:00').getDay() + 6) % 7;
    weekday[wd] += d.total;
  }
  const maxWd = weekday.indexOf(Math.max(...weekday));

  const isCurrent = month === currentMonth();
  const days = isCurrent ? Number(today().slice(8, 10)) : daysInMonth(month);
  const pct = (a, b) => (b ? Math.round((a / b - 1) * 100) : null);

  return {
    month,
    monthLabel: monthLabel(month),
    isCurrent,
    income: round2(cur.income),
    expenses: round2(cur.expenses),
    saved: round2(cur.income - cur.expenses),
    savingsRate: cur.income ? Math.round((cur.income - cur.expenses) / cur.income * 100) : null,
    transactions: cur.n,
    expensesChangePct: pct(cur.expenses, before.expenses),
    perDay: round2(cur.expenses / Math.max(1, days)),
    topCategories,
    biggest: biggest ? { ...biggest, label: getCategory(biggest.category)?.label } : null,
    favourite: favourite && favourite.n >= 2 ? { description: favourite.description, count: favourite.n, total: round2(favourite.total) } : null,
    weekday: weekday.map((v, i) => ({ day: WEEKDAYS()[i], total: round2(v) })),
    busiestDay: weekday[maxWd] > 0 ? WEEKDAYS()[maxWd] : null,
  };
}

module.exports = { monthlyReport };
