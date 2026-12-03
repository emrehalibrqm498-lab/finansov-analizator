/**
 * assistant/engine.js – „мозъкът“ на асистента: изпълнява намерението и съставя отговора.
 *
 * Всеки отговор е { text, cards, chips }:
 *   text  – текстът, който се показва и чете на глас (**удебелено**, редове с •);
 *   cards – „богати“ карти: добавени записи (с бутон Отмени), стълбове по категории,
 *           план с лимити (с бутон Приеми), внос от Excel (с бутон Внеси), цели, връзки;
 *   chips – предложения какво да попиташ после.
 *
 * Всички текстове минават през tr(), затова асистентът отговаря на езика
 * на съобщението (български, английски или немски).
 */

const { all, get, run, transaction } = require('../../db');
const { tr, fmtEur: eur, fmtNum, currentLang } = require('../../i18n');
const { getCategory, CATEGORIES } = require('../../categories');
const { today, currentMonth, addMonths, daysInMonth, monthLabel, monthDiff, pad } = require('../../lib/dates');
const nlu = require('./nlu');
const { parseQuickText } = require('../quickParse');
const { suggestCategory, learn } = require('../categorizer');
const { safeToSpend, upcomingPayments } = require('../daily');
const { forecastNextMonth } = require('../forecast');
const { monthlyReport } = require('../report');
const { computeHealthScore } = require('../healthScore');
const { generateInsights } = require('../insights');
const { detectRecurringCandidates } = require('../patterns');
const { processRecurring } = require('../recurringEngine');

const { bgnTo } = require('../../lib/rates');
const { currentCurrency } = require('../../i18n');
/** Сума в лева → във валутата на потребителя (за евро: ÷ 1,95583). */
const fromBgn = x => bgnTo(x, currentCurrency());
const round2 = x => Math.round(x * 100) / 100;
const pct = (a, b) => (b ? Math.round((a / b - 1) * 100) : null);

/* ---------------- Помощни заявки ---------------- */

function sumTx(userId, type, from, to, { category, search } = {}) {
  const where = ['user_id = ?', 'type = ?', 'date BETWEEN ? AND ?'];
  const p = [userId, type, from, to];
  if (category) { where.push('category = ?'); p.push(category); }
  if (search) {
    // SQLite LOWER() не познава кирилицата – затова филтрираме в JavaScript.
    const q = search.toLowerCase();
    const rows = all(`SELECT amount, description FROM transactions WHERE ${where.join(' AND ')}`, ...p)
      .filter(r => r.description.toLowerCase().includes(q));
    return { total: round2(rows.reduce((s, r) => s + r.amount, 0)), n: rows.length };
  }
  const r = get(`SELECT COALESCE(SUM(amount),0) AS total, COUNT(*) AS n FROM transactions WHERE ${where.join(' AND ')}`, ...p);
  return { total: round2(r.total), n: r.n };
}

function byCategory(userId, type, from, to) {
  return all(`SELECT category, SUM(amount) AS total, COUNT(*) AS n FROM transactions
    WHERE user_id = ? AND type = ? AND date BETWEEN ? AND ? GROUP BY category ORDER BY total DESC`, userId, type, from, to)
    .map(r => ({ ...r, total: round2(r.total) }));
}

/** Карта със стълбове по категории. */
function barsCard(rows, title) {
  const max = Math.max(...rows.map(r => r.total), 1);
  return {
    type: 'bars', title,
    items: rows.slice(0, 6).map(r => {
      const c = getCategory(r.category) || {};
      return { category: r.category, label: c.label || r.category, color: c.color, value: r.total, pct: Math.round(r.total / max * 100) };
    }),
  };
}

/** Същия по дължина период точно преди дадения (за сравнение). */
function previousPeriod(p) {
  if (p.month && (p.key === 'month' || p.key === 'lastMonth' || p.key === 'namedMonth')) {
    const m = addMonths(p.month, -1);
    const to = p.key === 'month' ? `${m}-${pad(Math.min(Number(today().slice(8, 10)), daysInMonth(m)))}` : `${m}-${pad(daysInMonth(m))}`;
    return { from: `${m}-01`, to, label: monthLabel(m) };
  }
  const a = new Date(`${p.from}T12:00:00`), b = new Date(`${p.to}T12:00:00`);
  const len = Math.round((b - a) / 86400000) + 1;
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const pa = new Date(a); pa.setDate(pa.getDate() - len);
  const pb = new Date(a); pb.setDate(pb.getDate() - 1);
  return { from: iso(pa), to: iso(pb), label: null };
}

function periodLabel(p) {
  return {
    today: tr('днес'), yesterday: tr('вчера'), week: tr('тази седмица'), lastWeek: tr('миналата седмица'),
    month: tr('този месец'), lastMonth: tr('миналия месец'), year: tr('тази година'),
  }[p.key] || tr('през {m}', { m: monthLabel(p.month) });
}

/** Различни думи според пола на асистента (важно е за българския). */
const g = (settings, female, male) => (settings.gender === 'male' ? tr(male) : tr(female));

/* ---------------- Записване на разходи и приходи ---------------- */

function addItems(userId, input, settings) {
  // Частите без сума се лепят към следващата: "бензин и масло 40" → един запис.
  const parts = [];
  let carry = '';
  for (const seg of nlu.splitItems(input)) {
    const s = `${carry} ${seg}`.trim();
    if (nlu.findAmounts(s).length) { parts.push(s); carry = ''; } else carry = s;
  }
  if (carry && parts.length) parts[parts.length - 1] += ` ${carry}`;

  const parsed = parts.map(part => {
    const income = nlu.R.incomeVerb.test(part);
    const bgn = nlu.findAmounts(part)[0]?.bgn;
    const clean = part.replace(nlu.STRIP_VERBS, ' ').replace(/\s(лева|лв\.?|bgn|евро|euros?|eur)(?=\s|$)/gi, ' ').replace(/\s+/g, ' ');
    const p = parseQuickText(clean.replace(nlu.R.incomeVerb, ' '));
    if (income) p.type = 'income';
    if (p.amount && bgn) { p.amount = round2(fromBgn(p.amount)); p.converted = true; }
    return p;
  }).filter(p => p.amount > 0);

  if (!parsed.length) {
    return { text: tr('Не открих сума. Напиши например: „кафе 3,50“ или „получих заплата 1850“.'), chips: chips(['add']) };
  }

  // Ако датата е казана само веднъж ("вчера: кафе 3 и обяд 12") – важи за всички.
  const dated = parsed.filter(p => p.dated);
  if (dated.length === 1) for (const p of parsed) if (!p.dated) { p.date = dated[0].date; p.dateLabel = dated[0].dateLabel; }

  const added = [];
  transaction(() => {
    for (const p of parsed) {
      const s = suggestCategory(p.description, p.type, userId);
      const category = s.category || (p.type === 'income' ? 'other_income' : 'other');
      const description = p.description || getCategory(category)?.label || '';
      const info = run(`INSERT INTO transactions (user_id, type, amount, category, description, date, source)
        VALUES (?, ?, ?, ?, ?, ?, 'manual')`, userId, p.type, Math.min(p.amount, 10_000_000), category, description.slice(0, 200), p.date);
      if (p.description) learn(userId, p.description, category);
      added.push({ id: Number(info.lastInsertRowid), type: p.type, amount: p.amount, category, description, date: p.date, dateLabel: p.dateLabel, converted: !!p.converted });
    }
  });

  const lines = added.map(a => `• ${a.description} – **${eur(a.amount)}** (${getCategory(a.category)?.label}${a.date !== today() ? `, ${a.dateLabel}` : ''})`);
  let text = `${added.length === 1 ? tr('Записах:') : tr('Записах {n} записа:', { n: added.length })}\n${lines.join('\n')}`;
  if (added.some(a => a.converted)) text += `\n${(currentCurrency() === 'EUR' ? tr('Сумата в лева превърнах в евро (1 € = 1,95583 лв.).') : tr('Сумата в лева превърнах в {c}.', { c: currentCurrency() }))}`;

  // Кратък коментар след записа: колко остава за днес и дали някой лимит е близо.
  const expenses = added.filter(a => a.type === 'expense');
  if (expenses.length) {
    const s = safeToSpend(userId);
    if (s.status === 'ok') text += `\n\n${tr('Днес ти остават още **{s}**.', { s: eur(Math.max(0, s.remainingToday)) })}`;
    else if (s.status === 'tight') text += `\n\n${tr('Днес вече си над дневната сума – утре ще е малко по-малко.')}`;
    else text += `\n\n${tr('Внимание: този месец парите вече са изчерпани.')}`;
    const month = currentMonth();
    for (const cat of [...new Set(expenses.map(a => a.category))]) {
      const b = get('SELECT monthly_limit FROM budgets WHERE user_id = ? AND category = ?', userId, cat);
      if (!b) continue;
      const spent = sumTx(userId, 'expense', `${month}-01`, `${month}-31`, { category: cat }).total;
      const p = Math.round(spent / b.monthly_limit * 100);
      if (p >= 80) text += `\n${tr('„{c}“ е на {p}% от лимита ({s} от {l}).', { c: getCategory(cat)?.label, p, s: eur(spent), l: eur(b.monthly_limit) })}`;
    }
  }
  return { text, cards: [{ type: 'added', items: added }], chips: chips(['safe', 'spentMonth', 'advice']) };
}

/* ---------------- Въпроси ---------------- */

function spentOrEarned(userId, text, type) {
  const p = nlu.parsePeriod(text);
  const info = nlu.parseCategoryInfo(text, type);
  let category = info?.id || null;
  // Ако питат за конкретно нещо ("за кафе", "for coffee", "für Kaffee"), а не за цяла
  // категория, търсим думата в описанията на записите.
  let search = null;
  if (!info?.byName) {
    const m = /(?:\sза|\sfor|\son|\sfür|\sна)\s+([\p{L}][\p{L}\s]{2,30}?)(?=\s(?:този|тази|миналия|миналата|през|днес|вчера|this|last|today|yesterday|in|diesen|letzten|heute|gestern|im)(?:\s|$|[?.!])|[?.!]|$)/u.exec(text);
    if (m && !/^(мен|ме|me|mich|month|месец|monat|week|седмица|woche)$/i.test(m[1].trim())) { search = m[1].trim(); category = null; }
  }
  const cur = sumTx(userId, type, p.from, p.to, { category, search });
  const prevP = previousPeriod(p);
  const prev = sumTx(userId, type, prevP.from, prevP.to, { category, search });
  const what = category ? getCategory(category)?.label : search;
  const label = periodLabel(p);

  let txt;
  if (type === 'expense') {
    txt = what
      ? tr('Разходите ти за „{w}“ {p} са **{s}**', { w: what, p: label, s: eur(cur.total) })
      : tr('Разходите ти {p} са **{s}**', { p: label, s: eur(cur.total) });
    txt += ` (${cur.n === 1 ? tr('1 запис') : tr('{n} записа', { n: cur.n })}).`;
  } else {
    txt = what
      ? tr('Приходите ти от „{w}“ {p} са **{s}**.', { w: what, p: label, s: eur(cur.total) })
      : tr('Приходите ти {p} са **{s}**.', { p: label, s: eur(cur.total) });
  }
  const change = pct(cur.total, prev.total);
  if (prev.total > 0 && change !== null && Math.abs(change) >= 3) {
    txt += ' ' + (change > 0
      ? tr('Това е с {p}% повече от предишния такъв период ({s}).', { p: change, s: eur(prev.total) })
      : tr('Това е с {p}% по-малко от предишния такъв период ({s}).', { p: Math.abs(change), s: eur(prev.total) }));
  }
  const cards = [];
  if (!what && cur.total > 0) {
    const rows = byCategory(userId, type, p.from, p.to);
    cards.push(barsCard(rows, type === 'expense' ? tr('По категории') : tr('Приходи по категории')));
    if (type === 'expense' && rows[0]) {
      txt += `\n${tr('Най-много отиват за **{c}** – {s} ({p}%).', { c: getCategory(rows[0].category)?.label, s: eur(rows[0].total), p: Math.round(rows[0].total / cur.total * 100) })}`;
    }
  }
  return { text: txt, cards, chips: chips(type === 'expense' ? ['advice', 'report', 'plan'] : ['spentMonth', 'balance']) };
}

function balance(userId) {
  const m = currentMonth();
  const inc = sumTx(userId, 'income', `${m}-01`, `${m}-31`).total;
  const exp = sumTx(userId, 'expense', `${m}-01`, `${m}-31`).total;
  const s = safeToSpend(userId);
  const text = `${tr('За {m}: приходи **{i}**, разходи **{e}**, баланс **{b}**.', { m: monthLabel(m), i: eur(inc), e: eur(exp), b: eur(inc - exp) })}\n` +
    tr('След предстоящите плащания и спестяването са ти свободни още **{f}** до края на месеца.', { f: eur(s.freeForMonth) });
  return { text, cards: [{ type: 'stats', items: [
    { label: tr('Приходи'), value: eur(inc), tone: 'income' },
    { label: tr('Разходи'), value: eur(exp), tone: 'expense' },
    { label: tr('Свободни'), value: eur(s.freeForMonth), tone: '' },
  ] }], chips: chips(['safe', 'advice']) };
}

function safe(userId) {
  const s = safeToSpend(userId);
  let text;
  if (s.status === 'over') text = tr('Този месец парите вече са изчерпани. Опитай да харчиш само за най-нужното до следващия приход.');
  else {
    text = tr('Днес можеш да похарчиш още **{r}**. Дневната ти сума е {d}, вече си похарчил(а) {s}.', { r: eur(Math.max(0, s.remainingToday)), d: eur(s.dailyAllowance), s: eur(s.spentToday) });
    if (s.status === 'tight') text += ` ${tr('Днес си над сумата – утре ще е малко по-малко.')}`;
  }
  text += `\n${tr('Остават {n} дни, а {g} заделям за спестяване.', { n: s.daysLeft, g: eur(s.savingsGoal) })}`;
  const up = upcomingPayments(userId, 7).filter(u => u.type === 'expense');
  if (up.length) {
    text += `\n${tr('Предстоят плащания: {l}.', { l: up.slice(0, 3).map(u => `${u.description} ${eur(u.amount)}`).join(', ') })}`;
  }
  return { text, chips: chips(['advice', 'spentToday']) };
}

function report(userId, text) {
  const t = text.toLowerCase();
  let p = nlu.parsePeriod(text);
  const explicitThis = /(този месец|this month|diesen monat)/.test(t);
  const month = p.month && (p.key !== 'month' || explicitThis) ? p.month : addMonths(currentMonth(), -1);
  const r = monthlyReport(userId, month);
  if (!r.transactions) return { text: tr('За {m} нямам записи.', { m: r.monthLabel }), chips: chips(['spentMonth']) };
  let txt = `${tr('**Отчет за {m}**', { m: r.monthLabel })}\n` +
    `• ${tr('Приходи {i}, разходи {e}.', { i: eur(r.income), e: eur(r.expenses) })}\n` +
    `• ${r.saved >= 0 ? tr('Спестено: **{s}** ({p}% от приходите).', { s: eur(r.saved), p: r.savingsRate ?? 0 }) : tr('Разходите са надвишили приходите с **{s}**.', { s: eur(-r.saved) })}\n`;
  if (r.expensesChangePct !== null) {
    txt += `• ${r.expensesChangePct > 0 ? tr('Разходите са с {p}% повече от предишния месец.', { p: r.expensesChangePct }) : r.expensesChangePct < 0 ? tr('Разходите са с {p}% по-малко от предишния месец.', { p: -r.expensesChangePct }) : tr('Разходите са колкото предишния месец.')}\n`;
  }
  if (r.biggest) txt += `• ${tr('Най-голям разход: {d} – {s}.', { d: r.biggest.description || r.biggest.label, s: eur(r.biggest.amount) })}\n`;
  if (r.favourite) txt += `• ${tr('Любимо място: {d} ({n} пъти, {s}).', { d: r.favourite.description, n: r.favourite.count, s: eur(r.favourite.total) })}\n`;
  if (r.busiestDay) txt += `• ${tr('Най-скъп ден от седмицата: {d}.', { d: r.busiestDay })}\n`;
  txt += r.savingsRate !== null && r.savingsRate >= 20 ? tr('Справяш се отлично – над препоръчителните 20%.') : tr('Целта е да спестяваш поне 20% от приходите. Искаш ли съвети как?');
  return {
    text: txt,
    cards: [barsCard(r.topCategories.map(c => ({ category: c.category, total: c.total })), tr('Къде отидоха парите')),
      { type: 'links', items: [{ label: tr('Пълен отчет'), href: `#/report`, icon: 'file' }] }],
    chips: chips(['advice', 'plan']),
  };
}

function plan(userId) {
  const f = forecastNextMonth(userId);
  if (!f.categories.length) return { text: tr('Още нямам достатъчно данни за план. Добави няколко разхода и приходи.'), chips: chips(['add']) };
  const cuts = f.categories.filter(c => c.type === 'expense' && c.cut >= 5);
  let text = `${tr('**План за {m}**', { m: f.monthLabel })}\n` +
    `• ${tr('Очаквани приходи: {s}', { s: eur(f.income) })}\n` +
    `• ${tr('Очаквани разходи: {s}', { s: eur(f.expenses) })}\n` +
    `• ${tr('Цел за спестяване: {s}{g}', { s: eur(f.savingsTarget), g: f.goalsNeed > 0 ? tr(' (за целите ти)') : '' })}\n`;
  if (cuts.length) {
    text += tr('За да стигнат парите, предлагам да намалиш: {l}.', { l: cuts.map(c => `${c.label} −${eur(c.cut)}`).join(', ') });
  } else {
    text += tr('С този бюджет ще спестиш около **{s}**. Предложих лимити по категории – можеш да ги приемеш с един бутон.', { s: eur(f.expectedSavings) });
  }
  const items = f.categories.filter(c => c.type === 'expense' && c.variable >= 1).slice(0, 7)
    .map(c => ({ category: c.category, label: c.label, color: c.color, limit: c.suggestedLimit, cut: c.cut || 0, forecast: c.forecast }));
  return { text, cards: [{ type: 'plan', month: f.month, monthLabel: f.monthLabel, items, applied: false }], chips: chips(['advice', 'goals']) };
}

function advice(userId, settings) {
  const tips = [];
  const month = currentMonth();
  const from3 = `${addMonths(month, -3)}-01`, to3 = `${addMonths(month, -1)}-${pad(daysInMonth(addMonths(month, -1)))}`;

  // 1) Спешни сигнали: превишени лимити, бързо темпо, необичайни разходи.
  for (const i of generateInsights(userId).filter(i => i.level === 'danger' || (i.level === 'warning' && i.icon !== 'search')).slice(0, 2)) {
    tips.push(`**${i.title}.** ${i.text}`);
  }

  // 2) Най-голямото „желание“ – колко ще спестиш, ако го намалиш с 20%.
  const wants = byCategory(userId, 'expense', from3, to3).filter(r => getCategory(r.category)?.group === 'wants');
  let extraSaving = 0;
  if (wants[0] && wants[0].total / 3 > 20) {
    const avg = wants[0].total / 3;
    extraSaving = avg * 0.2;
    tips.push(tr('Най-много харчиш за **{c}** – средно {a} на месец. Ако ги намалиш с 20%, ще спестиш **{m}** на месец или **{y}** на година.',
      { c: getCategory(wants[0].category)?.label, a: eur(avg), m: eur(extraSaving), y: eur(extraSaving * 12) }));
  }

  // 3) Малките разходи (под 10 €) за последните 30 дни – „кафето всеки ден“.
  const d30 = new Date(); d30.setDate(d30.getDate() - 30);
  const since = `${d30.getFullYear()}-${pad(d30.getMonth() + 1)}-${pad(d30.getDate())}`;
  const small = get(`SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS total FROM transactions WHERE user_id = ? AND type = 'expense'
    AND source != 'recurring' AND amount < 10 AND date >= ?`, userId, since);
  if (small.n >= 6) {
    tips.push(tr('Направил(а) си {n} малки покупки под 10 € за 30 дни – общо {s}. За година това са **{y}**. Малките суми се събират.',
      { n: small.n, s: eur(small.total), y: eur(small.total * 12) }));
  }

  // 4) Абонаменти – и скритите, които програмата е открила сама.
  const subs = get(`SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS total FROM recurring WHERE user_id = ? AND type = 'expense'
    AND active = 1 AND category IN ('entertainment', 'other')`, userId);
  const hidden = detectRecurringCandidates(userId);
  const subTotal = subs.total + hidden.reduce((s, h) => s + h.amount, 0);
  if (subs.n + hidden.length >= 2) {
    tips.push(tr('Абонаментите ти струват {m} на месец ({y} на година). Провери дали ползваш всички{h}.',
      { m: eur(subTotal), y: eur(subTotal * 12), h: hidden.length ? tr(' – открих и скрит абонамент: {d}', { d: hidden.map(h => h.description).join(', ') }) : '' }));
  }

  // 5) Правилото 50/30/20 за миналия месец.
  const last = addMonths(month, -1);
  const lastFrom = `${last}-01`, lastTo = `${last}-${pad(daysInMonth(last))}`;
  const inc = sumTx(userId, 'income', lastFrom, lastTo).total;
  if (inc > 0) {
    const wantsLast = byCategory(userId, 'expense', lastFrom, lastTo).filter(r => getCategory(r.category)?.group === 'wants').reduce((s, r) => s + r.total, 0);
    const share = Math.round(wantsLast / inc * 100);
    if (share > 30) tips.push(tr('Желанията (заведения, забавления, дрехи…) са {p}% от приходите ти – препоръката е до 30%. Разликата е {s} на месец.', { p: share, s: eur(wantsLast - inc * 0.3) }));
  }

  // 6) Предстоящи плащания – за какво да внимаваш тази седмица.
  const up = upcomingPayments(userId, 7).filter(u => u.type === 'expense');
  if (up.length) tips.push(tr('Внимавай: следващите 7 дни предстоят плащания за {s} ({l}).', { s: eur(up.reduce((a, u) => a + u.amount, 0)), l: up.map(u => u.description).slice(0, 3).join(', ') }));

  // 7) Ефект върху целите.
  const goal = get('SELECT * FROM goals WHERE user_id = ? AND saved_amount < target_amount ORDER BY deadline LIMIT 1', userId);
  if (goal && extraSaving > 0) {
    const avgSaved = (sumTx(userId, 'income', from3, to3).total - sumTx(userId, 'expense', from3, to3).total) / 3;
    const remaining = goal.target_amount - goal.saved_amount;
    if (avgSaved > 0) {
      const before = Math.ceil(remaining / avgSaved), after = Math.ceil(remaining / (avgSaved + extraSaving));
      if (before > after) tips.push(tr('С тази промяна ще стигнеш целта „{g}“ с {n} мес. по-рано.', { g: goal.name, n: before - after }));
    }
  }

  if (!tips.length) {
    return { text: tr('Справяш се добре – не виждам нищо тревожно. Продължавай да записваш разходите и да заделяш поне 20% от приходите.'), chips: chips(['plan', 'goals']) };
  }
  const text = `${g(settings, 'Ето какво забелязах:', 'Ето какво забелязах:')}\n${tips.slice(0, 5).map((t, i) => `${i + 1}. ${t}`).join('\n')}\n\n${tr('Искаш ли да ти направя план с лимити за следващия месец?')}`;
  return { text, cards: wants.length ? [barsCard(wants.map(w => ({ category: w.category, total: round2(w.total / 3) })), tr('Желания – средно на месец'))] : [], chips: chips(['plan', 'goals', 'subs']) };
}

/** Инвестициите: стойност, печалба, най-добра/най-лоша позиция и съвет за разпределението. */
function investments(userId) {
  const { portfolio } = require('../investments');
  const p = portfolio(userId);
  if (!p.items.length) {
    const tip = p.monthlySavings > 0 ? ` ${tr('Спестяваш средно {s} на месец – ако инвестираш половината при 6% годишно, след 10 години ще имаш около {v}.', { s: eur(p.monthlySavings), v: eur(futureValue(p.monthlySavings / 2, 6, 10)) })}` : '';
    return { text: tr('Още нямаш добавени инвестиции.') + tip, cards: [{ type: 'links', items: [{ label: tr('Инвестиции'), href: '#/investments', icon: 'coins' }] }], chips: chips(['advice']) };
  }
  let text = `${tr('Портфейлът ти струва **{v}** (вложени {c}).', { v: eur(p.total.value), c: eur(p.total.cost) })} ` +
    (p.total.profit >= 0 ? tr('Печалба: **{p}** ({pct}%).', { p: eur(p.total.profit), pct: fmtNum(p.total.profitPct) }) : tr('Загуба: **{p}** ({pct}%).', { p: eur(-p.total.profit), pct: fmtNum(p.total.profitPct) }));
  if (p.best) text += `
• ${tr('Най-добре: {n} ({p}%).', { n: p.best.name, p: fmtNum(p.best.profitPct) })}`;
  if (p.worst) text += `
• ${tr('Най-слабо: {n} ({p}%).', { n: p.worst.name, p: fmtNum(p.worst.profitPct) })}`;
  const top = p.allocation[0];
  if (top && top.share > 50) text += `
${tr('Внимание: {s}% от парите ти са в „{k}“. Разпредели ги, за да намалиш риска.', { s: top.share, k: top.label })}`;
  else text += `
${tr('Разпределението е добро – нито един вид не е над половината.')}`;
  return {
    text,
    cards: [{ type: 'bars', title: tr('Разпределение'), items: p.allocation.map(a => ({ label: a.label, value: a.value, pct: a.share, color: a.color })) },
      { type: 'links', items: [{ label: tr('Инвестиции'), href: '#/investments', icon: 'coins' }] }],
    chips: chips(['advice']),
  };
}

/** Бъдеща стойност при месечна вноска и годишна доходност (сложна лихва, месечно). */
function futureValue(monthly, ratePct, years, initial = 0) {
  const r = ratePct / 100 / 12, n = years * 12;
  return r ? initial * Math.pow(1 + r, n) + monthly * ((Math.pow(1 + r, n) - 1) / r) : initial + monthly * n;
}

/** „Да си купя ли телефон за 800?“ – може ли да си го позволи и какво ще струва на целите. */
function afford(userId, text) {
  const a = nlu.findAmounts(text)[0];
  if (!a) return { text: tr('Колко струва? Напиши например: „Мога ли да си позволя телефон за 800 €?“') };
  const price = round2(a.bgn ? fromBgn(a.value) : a.value);
  const s = safeToSpend(userId);
  const month = currentMonth();
  const from3 = `${addMonths(month, -3)}-01`, to3 = `${addMonths(month, -1)}-31`;
  const avgSaved = (sumTx(userId, 'income', from3, to3).total - sumTx(userId, 'expense', from3, to3).total) / 3;
  const lines = [];
  if (price <= s.freeForMonth * 0.5) {
    lines.push(tr('Да, можеш да си го позволиш. След покупката ще ти останат {r} свободни до края на месеца.', { r: eur(s.freeForMonth - price) }));
  } else if (price <= s.freeForMonth) {
    lines.push(tr('Можеш, но ще е стегнато: ще ти останат само {r} за {n} дни.', { r: eur(s.freeForMonth - price), n: s.daysLeft }));
  } else if (avgSaved > 0) {
    const months = Math.ceil((price - Math.max(0, s.freeForMonth)) / avgSaved);
    lines.push(tr('В момента не стига – свободни са ти {f}. Ако спестяваш както досега ({a} на месец), ще го събереш за около {n} мес.', { f: eur(s.freeForMonth), a: eur(avgSaved), n: months }));
  } else {
    lines.push(tr('В момента не можеш да си го позволиш – разходите ти са по-големи от приходите. Първо да намерим къде да спестиш.'));
  }
  const goal = get('SELECT * FROM goals WHERE user_id = ? AND saved_amount < target_amount ORDER BY deadline LIMIT 1', userId);
  if (goal && avgSaved > 0 && price > s.freeForMonth * 0.3) {
    lines.push(tr('Това ще забави целта „{g}“ с около {n} мес.', { g: goal.name, n: Math.max(1, Math.round(price / avgSaved)) }));
  }
  if (price > 200) lines.push(tr('Съвет: изчакай 48 часа преди голяма покупка – ако още я искаш, вземи я.'));
  return { text: lines.join('\n'), chips: chips(['advice', 'goals']) };
}

function goals(userId) {
  const list = all('SELECT * FROM goals WHERE user_id = ? ORDER BY deadline', userId);
  if (!list.length) return { text: tr('Още нямаш спестовни цели. Кажи ми например: „Искам да спестя 1000 € за лаптоп до юни“.'), chips: chips(['createGoal']) };
  const month = currentMonth();
  const from3 = `${addMonths(month, -3)}-01`, to3 = `${addMonths(month, -1)}-31`;
  const avgSaved = (sumTx(userId, 'income', from3, to3).total - sumTx(userId, 'expense', from3, to3).total) / 3;
  const items = list.map(gl => {
    const remaining = Math.max(0, gl.target_amount - gl.saved_amount);
    const monthsLeft = Math.max(1, monthDiff(month, gl.deadline.slice(0, 7)) + 1);
    return {
      name: gl.name, saved: gl.saved_amount, target: gl.target_amount, progress: Math.min(100, Math.round(gl.saved_amount / gl.target_amount * 100)),
      perMonth: round2(remaining / monthsLeft), done: remaining <= 0, deadline: gl.deadline, remaining,
    };
  });
  const lines = items.map(i => (i.done
    ? `• **${i.name}** – ${tr('постигната!')}`
    : `• **${i.name}** – ${tr('{p}% ({s} от {t}), отделяй {m} на месец', { p: i.progress, s: eur(i.saved), t: eur(i.target), m: eur(i.perMonth) })}`));
  const need = items.filter(i => !i.done).reduce((s, i) => s + i.perMonth, 0);
  let text = `${tr('Твоите цели:')}\n${lines.join('\n')}`;
  if (avgSaved > 0) {
    text += `\n\n${avgSaved >= need
      ? tr('Средно спестяваш {a} на месец – достатъчно за всички цели навреме.', { a: eur(avgSaved) })
      : tr('Средно спестяваш {a} на месец, а за целите трябват {n}. Липсват {d} на месец – мога да ти кажа къде да ги намериш.', { a: eur(avgSaved), n: eur(need), d: eur(need - avgSaved) })}`;
  }
  return { text, cards: [{ type: 'goals', items }], chips: chips(['advice', 'plan']) };
}

function subscriptions(userId) {
  const rec = all(`SELECT description, amount, day_of_month FROM recurring WHERE user_id = ? AND type = 'expense' AND active = 1 ORDER BY amount DESC`, userId);
  const hidden = detectRecurringCandidates(userId);
  if (!rec.length && !hidden.length) return { text: tr('Нямаш абонаменти или повтарящи се плащания.'), chips: chips(['advice']) };
  const total = rec.reduce((s, r) => s + r.amount, 0);
  let text = `${tr('Повтарящи се плащания: {n}, общо **{m}** на месец ({y} на година).', { n: rec.length, m: eur(total), y: eur(total * 12) })}\n` +
    rec.slice(0, 8).map(r => `• ${r.description} – ${eur(r.amount)} (${tr('на {d}-о число', { d: r.day_of_month })})`).join('\n');
  if (hidden.length) text += `\n\n${tr('Открих и плащания, които приличат на абонамент: {l}. Добави ги от таблото.', { l: hidden.map(h => `${h.description} ${eur(h.amount)}`).join(', ') })}`;
  return { text, cards: [{ type: 'links', items: [{ label: tr('Абонаменти'), href: '#/recurring', icon: 'repeat' }] }], chips: chips(['advice']) };
}

function health(userId) {
  const h = computeHealthScore(userId);
  if (h.score === null) return { text: h.message, chips: chips(['add']) };
  const weakest = [...h.components].sort((a, b) => a.points / a.max - b.points / b.max)[0];
  const text = tr('Финансовото ти здраве е **{s} от 100** – {g}.', { s: h.score, g: h.grade.toLowerCase() }) +
    `\n${tr('Най-слабото място: {l} ({v}). {t}', { l: weakest.label, v: weakest.value, t: weakest.tip })}`;
  return { text, cards: [{ type: 'stats', items: h.components.map(c => ({ label: c.label, value: `${c.points}/${c.max}`, tone: c.points / c.max >= 0.7 ? 'income' : c.points / c.max < 0.4 ? 'expense' : '' })) }], chips: chips(['advice']) };
}

function top(userId, text) {
  const p = nlu.parsePeriod(text);
  const rows = byCategory(userId, 'expense', p.from, p.to);
  if (!rows.length) return { text: tr('Нямам разходи за {p}.', { p: periodLabel(p) }), chips: chips(['add']) };
  const total = rows.reduce((s, r) => s + r.total, 0);
  const txt = `${tr('Най-много харчиш за ({p}):', { p: periodLabel(p) })}\n` +
    rows.slice(0, 3).map((r, i) => `${i + 1}. ${getCategory(r.category)?.label} – **${eur(r.total)}** (${Math.round(r.total / total * 100)}%)`).join('\n');
  return { text: txt, cards: [barsCard(rows, tr('По категории'))], chips: chips(['advice']) };
}

function setLimit(userId, text) {
  const category = nlu.parseCategory(text, 'expense');
  const amount = nlu.findAmounts(text)[0];
  if (!category) return { text: tr('За коя категория да сложа лимит? Напиши например: „лимит 150 за заведения“.') };
  const value = round2(amount.bgn ? fromBgn(amount.value) : amount.value);
  run(`INSERT INTO budgets (user_id, category, monthly_limit) VALUES (?, ?, ?)
       ON CONFLICT(user_id, category) DO UPDATE SET monthly_limit = excluded.monthly_limit`, userId, category, value);
  const m = currentMonth();
  const spent = sumTx(userId, 'expense', `${m}-01`, `${m}-31`, { category }).total;
  return {
    text: tr('Готово – лимит **{l}** на месец за „{c}“. Този месец вече си похарчил(а) {s} ({p}%).', { l: eur(value), c: getCategory(category)?.label, s: eur(spent), p: Math.round(spent / value * 100) }),
    chips: chips(['advice', 'plan']),
  };
}

function createGoal(userId, text) {
  const amount = nlu.findAmounts(text)[0];
  const t = ` ${text} `;
  // Име: след "за/for/für" до "до/by/bis" или края.
  const nm = /\s(?:за|for|für)\s+(.+?)(?=\s(?:до|by|until|bis|след|in)\s|\s\d|[.!?]|\s*$)/i.exec(t);
  let name = (nm ? nm[1] : tr('Нова цел')).replace(/\d+([.,]\d+)?\s*(€|евро|euro|eur|лв\.?|лева)?/gi, '').trim();
  name = name.charAt(0).toUpperCase() + name.slice(1, 60);
  // Срок: "до юни", "след 6 месеца", "in 6 months"; по подразбиране – след 6 месеца.
  let deadlineMonth = addMonths(currentMonth(), 6);
  const inN = /(?:след|in)\s+(\d{1,2})\s+(?:месец|month|monat)/i.exec(t);
  if (inN) deadlineMonth = addMonths(currentMonth(), Number(inN[1]));
  else {
    const p = nlu.parsePeriod(text);
    if (p.key === 'namedMonth') {
      deadlineMonth = p.month;
      while (deadlineMonth <= currentMonth()) deadlineMonth = addMonths(deadlineMonth, 12);
    }
  }
  const target = round2(amount.bgn ? fromBgn(amount.value) : amount.value);
  const deadline = `${deadlineMonth}-${pad(daysInMonth(deadlineMonth))}`;
  run('INSERT INTO goals (user_id, name, target_amount, saved_amount, deadline) VALUES (?, ?, ?, 0, ?)', userId, name, target, deadline);
  const months = Math.max(1, monthDiff(currentMonth(), deadlineMonth) + 1);
  return {
    text: tr('Създадох цел „{n}“: {t} до {d}. За да я постигнеш, отделяй по **{m}** на месец.', { n: name, t: eur(target), d: monthLabel(deadlineMonth), m: eur(target / months) }),
    cards: [{ type: 'links', items: [{ label: tr('Цели'), href: '#/goals', icon: 'target' }] }],
    chips: chips(['goals', 'advice']),
  };
}

function undo(userId) {
  // Последните записи, добавени от асистента, които още не са отменени.
  const msgs = all(`SELECT id, data FROM assistant_messages WHERE user_id = ? AND role = 'assistant' AND data LIKE '%"added"%' ORDER BY id DESC LIMIT 5`, userId);
  for (const m of msgs) {
    const data = JSON.parse(m.data || '{}');
    const card = (data.cards || []).find(c => c.type === 'added' && !c.undone);
    if (!card) continue;
    const r = undoCard(userId, m.id, card, data);
    return { text: tr('Изтрих последните записи ({n}).', { n: r }), chips: chips(['add']) };
  }
  const last = get(`SELECT * FROM transactions WHERE user_id = ? AND source = 'manual' ORDER BY id DESC LIMIT 1`, userId);
  if (!last) return { text: tr('Няма какво да отменя.') };
  run('DELETE FROM transactions WHERE id = ? AND user_id = ?', last.id, userId);
  return { text: tr('Изтрих последния запис: {d} – {s}.', { d: last.description, s: eur(last.amount) }) };
}

/** Изтрива записите от карта „Добавени“ и я маркира като отменена. */
function undoCard(userId, messageId, card, data) {
  let n = 0;
  for (const it of card.items) n += Number(run('DELETE FROM transactions WHERE id = ? AND user_id = ?', it.id, userId).changes);
  card.undone = true;
  run('UPDATE assistant_messages SET data = ? WHERE id = ?', JSON.stringify(data), messageId);
  return n;
}

function exportLinks() {
  return {
    text: tr('Ето всичките ти записи като таблица – отваря се директно в Excel. Можеш и да ми изпратиш Excel файл с бутона за прикачване – ще го прочета и ще вкарам записите.'),
    cards: [{ type: 'links', items: [
      { label: tr('Изтегли Excel (.xlsx)'), href: '/api/export.xlsx', icon: 'download', download: true },
      { label: 'CSV', href: '/api/export.csv', icon: 'download', download: true },
    ] }],
    chips: chips(['report']),
  };
}

/* ---------------- Разговорни отговори ---------------- */

function greeting(userId, settings, username) {
  const h = new Date().getHours();
  const hello = h < 11 ? tr('Добро утро') : h < 18 ? tr('Добър ден') : tr('Добър вечер');
  const s = safeToSpend(userId);
  let text = `${hello}, ${username}! `;
  text += s.status === 'over' ? tr('Този месец бюджетът е изчерпан – да видим къде можем да спестим?')
    : s.remainingToday <= 0 ? tr('За днес вече си похарчил(а) дневната сума. С какво да помогна?')
      : tr('Днес можеш да похарчиш още {r}. С какво да помогна?', { r: eur(s.remainingToday) });
  return { text, chips: chips(['spentMonth', 'advice', 'plan', 'add']) };
}

function help(settings) {
  const text = `${tr('Аз съм {n}, твоят финансов асистент. Мога да:', { n: settings.name })}\n` +
    `• ${tr('записвам разходи и приходи – „кафе 3,50 и обяд 12 вчера“, „получих заплата 1850“;')}\n` +
    `• ${tr('отговарям колко си похарчил(а) – „колко дадох за храна миналия месец?“;')}\n` +
    `• ${tr('правя отчет и план за следващия месец с лимити;')}\n` +
    `• ${tr('давам съвети къде да спестиш и за какво да внимаваш;')}\n` +
    `• ${tr('следя целите, лимитите и абонаментите ти;')}\n` +
    `• ${tr('чета Excel файлове с разходи и ги вкарвам, и ти давам таблица с всичко.')}\n` +
    tr('Можеш да ми пишеш или да ми говориш – на български, английски или немски.');
  return { text, chips: chips(['add', 'spentMonth', 'advice', 'plan']) };
}

/* ---------------- Предложения (chips) ---------------- */

function chips(keys) {
  const all = {
    add: tr('Добави кафе 3,50'),
    spentMonth: tr('Колко похарчих този месец?'),
    spentToday: tr('Колко похарчих днес?'),
    advice: tr('Къде мога да спестя?'),
    plan: tr('План за следващия месец'),
    report: tr('Отчет за миналия месец'),
    safe: tr('Колко мога да харча днес?'),
    goals: tr('Как вървят целите ми?'),
    subs: tr('Какви абонаменти имам?'),
    balance: tr('Какъв е балансът ми?'),
    createGoal: tr('Искам да спестя 1000 € за лаптоп до юни'),
  };
  return keys.map(k => all[k]).filter(Boolean);
}

/* ---------------- Главна функция ---------------- */

/**
 * Отговаря на съобщение. ctx = { settings, username }.
 * Връща { text, cards, chips, intent }.
 */
function respond(userId, rawText, ctx) {
  processRecurring(userId);
  const text = nlu.normalize(rawText);
  const intent = nlu.detectIntent(text);
  const { settings, username } = ctx;
  let r;
  switch (intent) {
    case 'add': r = addItems(userId, text, settings); break;
    case 'spent': r = spentOrEarned(userId, text, 'expense'); break;
    case 'earned': r = spentOrEarned(userId, text, 'income'); break;
    case 'balance': r = balance(userId); break;
    case 'safe': r = safe(userId); break;
    case 'report': r = report(userId, text); break;
    case 'plan': r = plan(userId); break;
    case 'advice': r = advice(userId, settings); break;
    case 'goals': r = goals(userId); break;
    case 'subs': r = subscriptions(userId); break;
    case 'health': r = health(userId); break;
    case 'afford': r = afford(userId, text); break;
    case 'invest': r = investments(userId); break;
    case 'top': r = top(userId, text); break;
    case 'setLimit': r = setLimit(userId, text); break;
    case 'createGoal': r = createGoal(userId, text); break;
    case 'undo': r = undo(userId); break;
    case 'export': r = exportLinks(); break;
    case 'greet': r = greeting(userId, settings, username); break;
    case 'bye': r = { text: tr('Чао! Ще съм тук, когато ти потрябвам.'), chips: chips(['spentMonth']) }; break;
    case 'thanks': r = { text: tr('Няма защо! Тук съм, когато ти трябвам.'), chips: chips(['add', 'advice']) }; break;
    case 'whoami':
    case 'help': r = help(settings); break;
    default:
      r = { text: g(settings, 'Не съм сигурна, че разбрах. Ето какво мога – или ми напиши разход със сума, например „обяд 12“.', 'Не съм сигурен, че разбрах. Ето какво мога – или ми напиши разход със сума, например „обяд 12“.'), chips: chips(['spentMonth', 'advice', 'plan', 'add']) };
  }
  return { cards: [], chips: [], ...r, intent };
}

module.exports = { help, respond, undoCard, chips, sumTx, byCategory, plan };
