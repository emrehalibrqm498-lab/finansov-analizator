/**
 * insights.js – предупреждения и съвети за текущия месец.
 *
 * Проверки:
 *  1. Лимити по категории – превишен (червено) или над 80% (жълто).
 *  2. Темпо на харчене – "при това темпо до края на месеца ще похарчиш X".
 *     Прогноза = похарчено / изминали дни × дни в месеца.
 *  3. Необичаен разход (откриване на аномалии) – z-оценка:
 *        z = (сума − средна) / стандартно отклонение
 *     Ако z > 2,5 – сумата е много над обичайното за категорията.
 *  4. Ръст спрямо предишните 3 месеца (> 25%).
 *  5. Правилото 50/30/20: 50% нужди, 30% желания, 20% спестявания.
 *  6. Абонаменти – колко струват на година.
 *  7. Спестовни цели – успяваме ли навреме.
 *
 * Всеки съвет: { level: 'danger'|'warning'|'info'|'success', icon (име на иконка), title, text }
 */

const { all, get } = require('../db');
const { getCategory } = require('../categories');
const { currentMonth, addMonths, daysInMonth, today, monthDiff } = require('../lib/dates');

const { tr, fmtEur: eur, fmtNum } = require('../i18n');
const fmtDate = d => d.split('-').reverse().join('.');

function generateInsights(userId) {
  const month = currentMonth();
  const day = Number(today().slice(8, 10));
  const dim = daysInMonth(month);
  const insights = [];

  // Разходи този месец по категории
  const spentRows = all(`SELECT category, SUM(amount) AS total FROM transactions
     WHERE user_id = ? AND type = 'expense' AND substr(date,1,7) = ? GROUP BY category`, userId, month);
  const spent = Object.fromEntries(spentRows.map(r => [r.category, r.total]));

  // Фиксираните (повтарящи се) разходи не се "разтеглят" при прогнозата за темпото.
  const fixedRows = all(`SELECT category, SUM(amount) AS total FROM transactions
     WHERE user_id = ? AND type = 'expense' AND source = 'recurring' AND substr(date,1,7) = ? GROUP BY category`, userId, month);
  const fixedNow = Object.fromEntries(fixedRows.map(r => [r.category, r.total]));
  const pendingFixed = Object.fromEntries(all(`SELECT category, SUM(amount) AS total FROM recurring
     WHERE user_id = ? AND type = 'expense' AND active = 1 AND day_of_month > ? GROUP BY category`, userId, day)
    .map(r => [r.category, r.total]));

  // Сметките (ток, вода, парно) се плащат веднъж месечно – тях не ги "разтягаме" по дни.
  const LUMPY = ['utilities', 'housing'];
  const projectFor = cat => {
    const fixed = fixedNow[cat] || 0;
    const variable = (spent[cat] || 0) - fixed;
    if (LUMPY.includes(cat)) return (spent[cat] || 0) + (pendingFixed[cat] || 0);
    return fixed + (pendingFixed[cat] || 0) + variable / day * dim;
  };

  // ---------- 1 и 2: лимити ----------
  const budgets = all('SELECT category, monthly_limit FROM budgets WHERE user_id = ?', userId);
  for (const b of budgets) {
    const cat = getCategory(b.category);
    if (!cat) continue;
    const s = spent[b.category] || 0;
    const pct = s / b.monthly_limit * 100;
    const projected = projectFor(b.category);
    if (s > b.monthly_limit + 0.005) {
      insights.push({ level: 'danger', icon: 'alert', title: tr('Превишен лимит: {c}', { c: cat.label }),
        text: tr('Похарчени са {s} от {l} ({p}%). Опитайте да не харчите повече в тази категория до края на месеца.', { s: eur(s), l: eur(b.monthly_limit), p: Math.round(pct) }) });
    } else if (pct >= 80) {
      insights.push({ level: 'warning', icon: 'alert', title: tr('Близо до лимита: {c}', { c: cat.label }),
        text: tr('Използвани са {p}% от лимита. Остават {r} за {d} дни.', { p: Math.round(pct), r: eur(b.monthly_limit - s), d: dim - day }) });
    } else if (projected > b.monthly_limit * 1.05 && day >= 5) {
      insights.push({ level: 'warning', icon: 'trend', title: tr('Бързо темпо: {c}', { c: cat.label }),
        text: tr('При сегашното темпо до края на месеца ще похарчите около {p} при лимит {l}. Препоръчително е до {d} на ден.', { p: eur(projected), l: eur(b.monthly_limit), d: eur((b.monthly_limit - s) / Math.max(1, dim - day)) }) });
    }
  }

  // ---------- 3: необичайни разходи (z-оценка) ----------
  const since = addMonths(month, -12) + '-01';
  const history = all(`SELECT category, amount FROM transactions
     WHERE user_id = ? AND type = 'expense' AND source != 'recurring' AND date >= ? AND substr(date,1,7) < ?`, userId, since, month);
  const byCat = {};
  for (const h of history) (byCat[h.category] = byCat[h.category] || []).push(h.amount);

  const recent = all(`SELECT * FROM transactions WHERE user_id = ? AND type = 'expense' AND source != 'recurring'
     AND substr(date,1,7) = ? ORDER BY amount DESC`, userId, month);
  let anomalies = 0;
  for (const t of recent) {
    const arr = byCat[t.category];
    if (!arr || arr.length < 5) continue;
    const m = arr.reduce((a, b) => a + b, 0) / arr.length;
    const sd = Math.sqrt(arr.reduce((s, v) => s + (v - m) ** 2, 0) / (arr.length - 1));
    if (sd === 0) continue;
    const z = (t.amount - m) / sd;
    if (z > 2.5 && t.amount - m > 20 && anomalies < 3) {
      anomalies++;
      insights.push({ level: 'warning', icon: 'search', title: tr('Необичаен разход'),
        text: tr('„{d}“ за {a} на {date} е {x} пъти над обичайното за „{c}“ (средно {m}).', { d: t.description || getCategory(t.category)?.label, a: eur(t.amount), date: fmtDate(t.date), x: fmtNum(t.amount / m), c: getCategory(t.category)?.label, m: eur(m) }) });
    }
  }

  // ---------- 4: ръст спрямо предишните 3 месеца ----------
  const prevFrom = addMonths(month, -3), prevTo = addMonths(month, -1);
  const prevRows = all(`SELECT category, SUM(amount) / 3.0 AS avg FROM transactions
     WHERE user_id = ? AND type = 'expense' AND substr(date,1,7) BETWEEN ? AND ? GROUP BY category`, userId, prevFrom, prevTo);
  const growth = [];
  for (const r of prevRows) {
    const projected = projectFor(r.category);
    if (r.avg > 0 && projected > r.avg * 1.25 && projected - r.avg > 25) {
      growth.push({ cat: r.category, pct: Math.round((projected / r.avg - 1) * 100), projected, avg: r.avg });
    }
  }
  growth.sort((a, b) => b.pct - a.pct).slice(0, 2).forEach(g => {
    if (budgets.some(b => b.category === g.cat)) return; // вече има съвет за лимита
    insights.push({ level: 'info', icon: 'chart', title: tr('Повече разходи за {c}', { c: getCategory(g.cat)?.label }),
      text: tr('Очаква се този месец да похарчите {p} – с {pct}% повече от средното за последните 3 месеца ({a}).', { p: eur(g.projected), pct: g.pct, a: eur(g.avg) }) });
  });

  // ---------- 5: правилото 50/30/20 (за последния завършен месец) ----------
  const last = addMonths(month, -1);
  const lastRows = all(`SELECT type, category, SUM(amount) AS total FROM transactions
     WHERE user_id = ? AND substr(date,1,7) = ? GROUP BY type, category`, userId, last);
  const income = lastRows.filter(r => r.type === 'income').reduce((s, r) => s + r.total, 0);
  if (income > 0) {
    let needs = 0, wants = 0;
    for (const r of lastRows.filter(r => r.type === 'expense')) {
      if (getCategory(r.category)?.group === 'needs') needs += r.total; else wants += r.total;
    }
    const savings = income - needs - wants;
    const p = x => Math.round(x / income * 100);
    const rate = p(savings);
    if (rate >= 20) {
      insights.push({ level: 'success', icon: 'trophy', title: tr('Отлично спестяване'),
        text: tr('Миналия месец сте спестили {r}% от приходите ({s}). Правилото 50/30/20 препоръчва поне 20% – справяте се!', { r: rate, s: eur(savings) }) });
    } else {
      insights.push({ level: rate < 0 ? 'danger' : 'info', icon: 'scale', title: tr('Правилото 50/30/20'),
        text: tr('Миналия месец: нужди {n}% (препоръка 50%), желания {w}% (30%), спестено {r}% (20%).', { n: p(needs), w: p(wants), r: rate }) +
          (p(wants) > 30 ? ' ' + tr('Ако намалите желанията до 30%, ще спестите още около {s} на месец.', { s: eur(wants - income * 0.3) }) : '') });
    }
  }

  // ---------- 6: абонаменти ----------
  const subs = get(`SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS total FROM recurring
     WHERE user_id = ? AND type = 'expense' AND active = 1 AND category = 'entertainment'`, userId);
  if (subs.n >= 2) {
    insights.push({ level: 'info', icon: 'repeat', title: tr('Абонаменти'),
      text: tr('Имате {n} абонамента за забавления за {m} на месец, т.е. {y} на година. Проверете дали ползвате всички.', { n: subs.n, m: eur(subs.total), y: eur(subs.total * 12) }) });
  }

  // ---------- 7: спестовни цели ----------
  const goals = all('SELECT * FROM goals WHERE user_id = ? AND saved_amount < target_amount', userId);
  for (const g of goals) {
    const monthsLeft = monthDiff(month, g.deadline.slice(0, 7));
    const need = g.target_amount - g.saved_amount;
    if (monthsLeft < 0) {
      insights.push({ level: 'danger', icon: 'target', title: tr('Изтекъл срок: {g}', { g: g.name }),
        text: tr('Срокът е минал, а остават {n}. Задайте нов срок.', { n: eur(need) }) });
    } else {
      const perMonth = need / Math.max(1, monthsLeft);
      insights.push({ level: 'info', icon: 'target', title: tr('Цел „{g}“', { g: g.name }),
        text: tr('За да съберете {t} навреме, отделяйте по {m} на месец (остават {n}).', { t: eur(g.target_amount), m: eur(perMonth), n: eur(need) }) });
    }
  }

  // Подреждаме по важност.
  const order = { danger: 0, warning: 1, info: 2, success: 3 };
  insights.sort((a, b) => order[a.level] - order[b.level]);
  return insights;
}

module.exports = { generateInsights };
