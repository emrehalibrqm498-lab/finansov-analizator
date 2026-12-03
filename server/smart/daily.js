/**
 * daily.js – „Колко мога да похарча днес?“ и предстоящите плащания.
 *
 * БЕЗОПАСНА СУМА ЗА ДЕНЯ
 *   Свободни пари = (получени приходи + очаквани приходи до края на месеца)
 *                 − похарчено този месец
 *                 − предстоящи фиксирани плащания (наем, абонаменти)
 *                 − сумата, която трябва да отделим за спестяване
 *   Сума за днес  = свободни пари / оставащите дни (включително днес)
 *
 * Така потребителят получава едно число всяка сутрин и знае дали
 * може да си позволи нещо, без да бута спестяванията.
 */

const { all, get } = require('../db');
const { currentMonth, addMonths, daysInMonth, today, pad } = require('../lib/dates');
const { goalsMonthlyNeed } = require('./forecast');

const round2 = x => Math.round(x * 100) / 100;

function safeToSpend(userId) {
  const month = currentMonth();
  const todayStr = today();
  const day = Number(todayStr.slice(8, 10));
  const daysLeft = daysInMonth(month) - day + 1;

  const sum = (sql, ...p) => get(sql, ...p)?.total || 0;
  const incomeSoFar = sum(`SELECT SUM(amount) AS total FROM transactions
    WHERE user_id = ? AND type = 'income' AND substr(date,1,7) = ?`, userId, month);
  const spentMonth = sum(`SELECT SUM(amount) AS total FROM transactions
    WHERE user_id = ? AND type = 'expense' AND substr(date,1,7) = ?`, userId, month);
  const spentToday = sum(`SELECT SUM(amount) AS total FROM transactions
    WHERE user_id = ? AND type = 'expense' AND date = ?`, userId, todayStr);

  const pending = all(`SELECT type, amount FROM recurring WHERE user_id = ? AND active = 1
    AND day_of_month > ? AND start_month <= ?`, userId, day, month);
  const pendingIncome = pending.filter(r => r.type === 'income').reduce((s, r) => s + r.amount, 0);
  const pendingFixed = pending.filter(r => r.type === 'expense').reduce((s, r) => s + r.amount, 0);

  const expectedIncome = incomeSoFar + pendingIncome;
  const savingsGoal = Math.max(goalsMonthlyNeed(userId, month), expectedIncome * 0.1);

  // Свободните пари, преди да броим днешните разходи.
  const freeBeforeToday = expectedIncome - (spentMonth - spentToday) - pendingFixed - savingsGoal;
  const dailyAllowance = Math.max(0, freeBeforeToday / daysLeft);
  const remainingToday = dailyAllowance - spentToday;

  let status = 'ok';
  if (freeBeforeToday <= 0) status = 'over';
  else if (remainingToday < 0) status = 'tight';

  return {
    daysLeft,
    dailyAllowance: round2(dailyAllowance),
    spentToday: round2(spentToday),
    remainingToday: round2(remainingToday),
    freeForMonth: round2(Math.max(0, freeBeforeToday - spentToday)),
    savingsGoal: round2(savingsGoal),
    pendingFixed: round2(pendingFixed),
    pendingIncome: round2(pendingIncome),
    status,
  };
}

/** Повтарящите се плащания и приходи през следващите `days` дни. */
function upcomingPayments(userId, days = 7) {
  const todayStr = today();
  const month = currentMonth();
  const items = all('SELECT * FROM recurring WHERE user_id = ? AND active = 1', userId);
  const toDay = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000;
  const out = [];
  for (const r of items) {
    for (const m of [month, addMonths(month, 1)]) {
      if (m < r.start_month) continue;
      const date = `${m}-${pad(Math.min(r.day_of_month, daysInMonth(m)))}`;
      // Днешното плащане вече е записано автоматично – търсим само бъдещите.
      if (date <= todayStr) continue;
      const inDays = toDay(date) - toDay(todayStr);
      if (inDays <= days) out.push({ id: r.id, description: r.description, amount: r.amount, type: r.type, category: r.category, date, inDays });
      break;
    }
  }
  return out.sort((a, b) => a.inDays - b.inDays);
}

/** Поредни дни (до днес или вчера), в които има поне един ръчно въведен запис. */
function loggingStreak(userId) {
  const rows = all(`SELECT DISTINCT date FROM transactions WHERE user_id = ? AND source != 'recurring'
    ORDER BY date DESC LIMIT 400`, userId).map(r => r.date);
  const set = new Set(rows);
  const d = new Date();
  const iso = x => `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
  if (!set.has(iso(d))) d.setDate(d.getDate() - 1); // днес още не е въведено – броим от вчера
  let streak = 0;
  while (set.has(iso(d))) {
    streak++;
    d.setDate(d.getDate() - 1);
  }
  return streak;
}

module.exports = { safeToSpend, upcomingPayments, loggingStreak };
