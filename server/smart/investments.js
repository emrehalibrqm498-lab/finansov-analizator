/**
 * investments.js – инвестиционен портфейл: стойност, печалба и разпределение.
 *
 *  - Акции, фондове (ETF), крипто, злато: стойност = брой × текуща цена
 *    (цената се въвежда ръчно – няма платени борсови данни).
 *  - Депозити и облигации с годишна лихва r: сложна лихва за изминалото време
 *        стойност = вложено × (1 + r/100)^(дни / 365)
 *  - Печалба = стойност − вложено;  доходност % = печалба / вложено × 100
 *  - Годишна доходност (CAGR) = (стойност / вложено)^(365 / дни) − 1  (ако е минал поне месец)
 */

const { all, get } = require('../db');
const { tr } = require('../i18n');
const { today, currentMonth, addMonths } = require('../lib/dates');

const KINDS = {
  stock: { label: 'Акции', color: '#2563eb' },
  etf: { label: 'Фондове (ETF)', color: '#059669' },
  crypto: { label: 'Крипто', color: '#f59e0b' },
  deposit: { label: 'Депозит', color: '#0ea5e9' },
  bond: { label: 'Облигации', color: '#7c3aed' },
  gold: { label: 'Злато', color: '#ca8a04' },
  other: { label: 'Друго', color: '#64748b' },
};

const round2 = x => Math.round(x * 100) / 100;
const daysBetween = (a, b) => Math.max(0, Math.round((new Date(`${b}T12:00:00`) - new Date(`${a}T12:00:00`)) / 86400000));

function enrich(inv) {
  const cost = inv.quantity * inv.buy_price;
  const days = daysBetween(inv.buy_date, today());
  let value;
  if ((inv.kind === 'deposit' || inv.kind === 'bond') && inv.rate && !inv.current_price) {
    value = cost * Math.pow(1 + inv.rate / 100, days / 365);
  } else {
    value = inv.quantity * (inv.current_price ?? inv.buy_price);
  }
  const profit = value - cost;
  const cagr = days >= 30 && cost > 0 && value > 0 ? (Math.pow(value / cost, 365 / days) - 1) * 100 : null;
  return {
    ...inv,
    kindLabel: tr(KINDS[inv.kind]?.label || 'Друго'),
    color: KINDS[inv.kind]?.color || '#64748b',
    cost: round2(cost),
    value: round2(value),
    profit: round2(profit),
    profitPct: cost > 0 ? round2(profit / cost * 100) : 0,
    cagr: cagr === null ? null : round2(cagr),
    days,
  };
}

/** Целият портфейл с обобщение. */
function portfolio(userId) {
  const items = all('SELECT * FROM investments WHERE user_id = ? ORDER BY buy_date', userId).map(enrich);
  const value = items.reduce((s, i) => s + i.value, 0);
  const cost = items.reduce((s, i) => s + i.cost, 0);
  const byKind = {};
  for (const i of items) {
    byKind[i.kind] = byKind[i.kind] || { kind: i.kind, label: i.kindLabel, color: i.color, value: 0 };
    byKind[i.kind].value += i.value;
  }
  const allocation = Object.values(byKind).map(k => ({ ...k, value: round2(k.value), share: value ? Math.round(k.value / value * 100) : 0 }))
    .sort((a, b) => b.value - a.value);
  const sorted = [...items].sort((a, b) => b.profitPct - a.profitPct);

  // Средно спестяване за последните 3 месеца – за калкулатора „колко да инвестирам“.
  const m = currentMonth();
  const r = get(`SELECT COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE -amount END), 0) AS s FROM transactions
    WHERE user_id = ? AND substr(date,1,7) BETWEEN ? AND ?`, userId, addMonths(m, -3), addMonths(m, -1));

  return {
    items,
    total: { value: round2(value), cost: round2(cost), profit: round2(value - cost), profitPct: cost ? round2((value - cost) / cost * 100) : 0 },
    allocation,
    best: sorted[0] || null,
    worst: sorted.length > 1 ? sorted[sorted.length - 1] : null,
    monthlySavings: round2(Math.max(0, r.s / 3)),
    kinds: Object.entries(KINDS).map(([id, k]) => ({ id, label: tr(k.label), color: k.color })),
  };
}

module.exports = { portfolio, enrich, KINDS };
