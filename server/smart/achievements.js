/**
 * achievements.js – постижения (геймификация).
 *
 * Малки награди мотивират хората да продължат да записват разходите си.
 * Всяко постижение има условие, което се проверява върху данните,
 * и прогрес от 0 до 1, за да се вижда колко остава.
 */

const { all, get } = require('../db');
const { currentMonth, addMonths } = require('../lib/dates');
const { loggingStreak } = require('./daily');
const { tr } = require('../i18n');

const clamp01 = x => Math.max(0, Math.min(1, x));

function computeAchievements(userId) {
  const count = (sql, ...p) => get(sql, ...p)?.n || 0;
  const now = currentMonth();
  const last = addMonths(now, -1);

  const manual = count(`SELECT COUNT(*) AS n FROM transactions WHERE user_id = ? AND source != 'recurring'`, userId);
  const receipts = count(`SELECT COUNT(*) AS n FROM transactions WHERE user_id = ? AND source = 'receipt'`, userId);
  const recurring = count('SELECT COUNT(*) AS n FROM recurring WHERE user_id = ?', userId);
  const budgets = count('SELECT COUNT(*) AS n FROM budgets WHERE user_id = ?', userId);
  const goalsDone = count('SELECT COUNT(*) AS n FROM goals WHERE user_id = ? AND saved_amount >= target_amount', userId);
  const goalsAny = count('SELECT COUNT(*) AS n FROM goals WHERE user_id = ?', userId);
  const streak = loggingStreak(userId);

  // Месечни салда за последните 3 завършени месеца
  const months = [addMonths(now, -3), addMonths(now, -2), last];
  const balances = months.map(m => {
    const r = get(`SELECT
        COALESCE(SUM(CASE WHEN type='income' THEN amount END),0) AS inc,
        COALESCE(SUM(CASE WHEN type='expense' THEN amount END),0) AS exp
      FROM transactions WHERE user_id = ? AND substr(date,1,7) = ?`, userId, m);
    return r;
  });
  const positiveMonths = balances.filter(b => b.inc > 0 && b.inc > b.exp).length;
  const lastRate = balances[2].inc > 0 ? (balances[2].inc - balances[2].exp) / balances[2].inc : 0;

  // Спазени ли са всички лимити миналия месец?
  const limits = all('SELECT category, monthly_limit FROM budgets WHERE user_id = ?', userId);
  const kept = limits.filter(b => (get(`SELECT COALESCE(SUM(amount),0) AS s FROM transactions
     WHERE user_id = ? AND type='expense' AND category = ? AND substr(date,1,7) = ?`, userId, b.category, last).s) <= b.monthly_limit).length;

  const list = [
    { id: 'first', icon: 'sparkles', title: tr('Първи стъпки'), text: tr('Добави първия си запис.'), progress: clamp01(manual / 1) },
    { id: 'streak7', icon: 'flame', title: tr('Седмица подред'), text: tr('Записвай разходите си 7 дни подред.'), progress: clamp01(streak / 7), detail: tr('{a} от {b} дни', { a: streak, b: 7 }) },
    { id: 'hundred', icon: 'list', title: tr('Сто записа'), text: tr('Събери 100 записа.'), progress: clamp01(manual / 100), detail: tr('{a} от {b}', { a: Math.min(manual, 100), b: 100 }) },
    { id: 'scanner', icon: 'scan', title: tr('Без писане'), text: tr('Добави разход от касова бележка.'), progress: clamp01(receipts / 1) },
    { id: 'planner', icon: 'target', title: tr('Плановик'), text: tr('Задай лимити за поне 3 категории.'), progress: clamp01(budgets / 3), detail: tr('{a} от {b}', { a: Math.min(budgets, 3), b: 3 }) },
    { id: 'autopilot', icon: 'repeat', title: tr('Автопилот'), text: tr('Добави 3 повтарящи се плащания.'), progress: clamp01(recurring / 3), detail: tr('{a} от {b}', { a: Math.min(recurring, 3), b: 3 }) },
    { id: 'saver', icon: 'wallet', title: tr('Спестител'), text: tr('Спести поне 20% от приходите за месец.'), progress: clamp01(lastRate / 0.2), detail: tr('{p}% миналия месец', { p: Math.round(lastRate * 100) }) },
    { id: 'disciplined', icon: 'shield', title: tr('Дисциплина'), text: tr('Спази всички лимити за цял месец.'), progress: limits.length ? clamp01(kept / limits.length) : 0, detail: limits.length ? tr('{a} от {b} лимита', { a: kept, b: limits.length }) : tr('няма лимити') },
    { id: 'green3', icon: 'trend', title: tr('Три месеца на плюс'), text: tr('Три поредни месеца с повече приходи, отколкото разходи.'), progress: clamp01(positiveMonths / 3), detail: tr('{a} от {b}', { a: positiveMonths, b: 3 }) },
    { id: 'dreamer', icon: 'flag', title: tr('Мечтател'), text: tr('Създай спестовна цел.'), progress: clamp01(goalsAny / 1) },
    { id: 'goal', icon: 'trophy', title: tr('Мисията изпълнена'), text: tr('Постигни спестовна цел.'), progress: clamp01(goalsDone / 1) },
  ];
  for (const a of list) a.unlocked = a.progress >= 1;
  return { streak, unlocked: list.filter(a => a.unlocked).length, total: list.length, list };
}

module.exports = { computeAchievements };
