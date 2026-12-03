/**
 * assistant/llm.js – ПО ЖЕЛАНИЕ: връзка с голям езиков модел (Claude API).
 *
 * Асистентът работи напълно и без него – собственият ни NLU разбира записите,
 * въпросите за разходи, отчети, планове, съвети, цели и т.н.
 * Ако на сървъра е зададена променливата ANTHROPIC_API_KEY, свободните въпроси,
 * които правилата не разбират (напр. „Да си купя ли телефон за 800 €?“),
 * отиват към модела заедно с кратко обобщение на финансите на потребителя.
 * Моделът НЕ пипа базата – само съветва. При грешка или липса на ключ
 * асистентът отговаря с вградения си отговор.
 *
 * Променливи: ANTHROPIC_API_KEY (задължителна), ANTHROPIC_MODEL (по избор).
 */

const { all } = require('../../db');
const { currentMonth, addMonths, monthLabel, today } = require('../../lib/dates');
const { safeToSpend, upcomingPayments } = require('../daily');
const { forecastNextMonth } = require('../forecast');
const { getCategory } = require('../../categories');

const enabled = () => !!process.env.ANTHROPIC_API_KEY;
const LANG_NAMES = { bg: 'Bulgarian', en: 'English', de: 'German' };

/** Кратко обобщение на финансите – това е „контекстът“, който моделът вижда. */
function snapshot(userId) {
  const m = currentMonth(), prev = addMonths(m, -1);
  const sums = month => Object.fromEntries(all(`SELECT type, ROUND(SUM(amount),2) AS t FROM transactions WHERE user_id = ? AND substr(date,1,7) = ? GROUP BY type`, userId, month).map(r => [r.type, r.t]));
  const cats = all(`SELECT category, ROUND(SUM(amount),2) AS t FROM transactions WHERE user_id = ? AND type = 'expense' AND substr(date,1,7) = ? GROUP BY category ORDER BY t DESC LIMIT 6`, userId, prev)
    .map(r => `${getCategory(r.category)?.bg}: ${r.t}`);
  const f = forecastNextMonth(userId);
  const s = safeToSpend(userId);
  const goals = all('SELECT name, target_amount, saved_amount, deadline FROM goals WHERE user_id = ?', userId)
    .map(g => `${g.name}: ${g.saved_amount}/${g.target_amount} until ${g.deadline}`);
  const budgets = all('SELECT category, monthly_limit FROM budgets WHERE user_id = ?', userId).map(b => `${getCategory(b.category)?.bg}: ${b.monthly_limit}`);
  return [
    `Today: ${today()}. Currency: ${require('../../i18n').currentCurrency()}.`,
    `This month (${m}): income ${sums(m).income || 0}, expenses ${sums(m).expense || 0}.`,
    `Last month (${prev}): income ${sums(prev).income || 0}, expenses ${sums(prev).expense || 0}; top expense categories: ${cats.join(', ') || 'none'}.`,
    `Safe to spend today: ${s.remainingToday.toFixed(2)} (daily allowance ${s.dailyAllowance.toFixed(2)}, ${s.daysLeft} days left, free for month ${s.freeForMonth.toFixed(2)}).`,
    `Forecast for ${f.month}: income ${f.income}, expenses ${f.expenses}, savings target ${f.savingsTarget}.`,
    `Goals: ${goals.join('; ') || 'none'}. Budgets: ${budgets.join('; ') || 'none'}.`,
    `Upcoming payments (7 days): ${upcomingPayments(userId, 7).map(u => `${u.description} ${u.amount}`).join(', ') || 'none'}.`,
  ].join('\n');
}

/**
 * Пита модела. history – последните съобщения [{ role, text }].
 * Връща текст или null (ако няма ключ или има грешка).
 */
async function askLLM(userId, text, { settings, username, lang, history }) {
  if (!enabled()) return null;
  const system = `You are ${settings.name}, a ${settings.gender === 'male' ? 'male' : 'female'} personal finance assistant inside the budgeting app "Fina". ` +
    `The user's name is ${username}. Always answer in ${LANG_NAMES[lang] || 'Bulgarian'}. Be warm, concise (max 120 words) and practical. ` +
    'Use only the data below; never invent numbers. Format: plain text, you may use **bold** and lines starting with "• ". ' +
    'You cannot change data yourself; to log an expense the user just writes it (e.g. "coffee 3.50"). ' +
    'If the user wants something risky or unaffordable, say so kindly with numbers.\n\nUSER FINANCES:\n' + snapshot(userId);
  const messages = [...history.slice(-8).map(m => ({ role: m.role, content: m.text || '…' })), { role: 'user', content: text }];
  // API-то иска редуване user/assistant и първо user – чистим последователните повторения.
  const clean = [];
  for (const m of messages) {
    if (clean.length && clean[clean.length - 1].role === m.role) clean[clean.length - 1].content += `\n${m.content}`;
    else clean.push({ ...m });
  }
  while (clean.length && clean[0].role !== 'user') clean.shift();

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-5', max_tokens: 600, system, messages: clean }),
    });
    clearTimeout(timer);
    if (!res.ok) { console.error('LLM:', res.status, (await res.text()).slice(0, 200)); return null; }
    const data = await res.json();
    return (data.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n').trim() || null;
  } catch (err) {
    console.error('LLM:', err.message);
    return null;
  }
}

module.exports = { askLLM, enabled, snapshot };
