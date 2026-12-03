/**
 * views/dashboard.js – Табло.
 *
 * Отгоре надолу (така е удобно на телефон):
 *  1. Баланс за месеца и „Можеш да харчиш днес“
 *  2. Предстоящи плащания (7 дни) – хоризонтален списък
 *  3. Открити скрити абонаменти
 *  4. Съвети, финансово здраве, лимити
 *  5. Показатели, графики, последни записи, карта на разходите
 *
 * Всяка секция може да се СВИЕ (остава само заглавието – докосваш го и се
 * отваря пак) или да се СКРИЕ напълно от „Подреди таблото“. Изборът се пази
 * в браузъра (виж prefs.js), така че таблото не заема място с неща, които
 * потребителят не гледа всеки ден.
 */

import { api, categoryById } from '../api.js';
import { icon } from '../icons.js';
import {
  eur, esc, monthLabel, addMonths, currentMonthStr, insightHtml, progressBar, animateCounters,
  catTile, relDate, fmtDate, toast, showError, emptyState, monthShortOnly,
} from '../ui.js';
import { categoryDoughnut, trendBars, cumulativeLine } from '../charts.js';
import { openEditSheet } from '../actions.js';
import { openSheet } from '../sheet.js';
import { getPrefs, toggleIn, updatePrefs } from '../prefs.js';
import { t } from '../i18n.js';

let month = currentMonthStr();
let showAllInsights = false;
let cache = null; // последните заредени данни – за бързо прерисуване при свиване

/** Всички секции на таблото: ключ → [иконка, заглавие]. */
export const SECTIONS = {
  hero: ['wallet', 'Баланс и сума за деня'],
  upcoming: ['calendar', 'Предстоящи 7 дни'],
  hidden_subs: ['sparkles', 'Скрит абонамент'],
  insights: ['zap', 'Съвети'],
  health: ['shield', 'Финансово здраве'],
  limits: ['target', 'Лимити'],
  kpis: ['pie', 'Показатели'],
  categories: ['pie', 'Разходи по категории'],
  cumulative: ['trend', 'Натрупани разходи'],
  trend: ['chart', 'Последните 12 месеца'],
  recent: ['list', 'Последни записи'],
  heatmap: ['calendar', 'Карта на разходите'],
};

function greeting() {
  const h = new Date().getHours();
  return h < 11 ? t('Добро утро') : h < 18 ? t('Добър ден') : t('Добър вечер');
}

export async function render(el) {
  const isCurrent = month === currentMonthStr();
  const [d, budgets, health, patterns, recent, today] = await Promise.all([
    api.get(`/api/dashboard?month=${month}`),
    api.get('/api/budgets'),
    api.get('/api/health'),
    api.get('/api/patterns/recurring'),
    api.get(`/api/transactions?month=${month}`),
    isCurrent ? api.get('/api/today') : Promise.resolve(null),
  ]);
  cache = { d, budgets, health, patterns, recent, today };
  draw(el);
}

/* ---------------- Обвивки на секциите ---------------- */

/** Секция-карта със заглавие и бутон за свиване. */
function card(id, { tile, title, sub = '', right = '' }, body, extraClass = '') {
  const { hidden, collapsed } = getPrefs();
  if (hidden.includes(id)) return '';
  const isCollapsed = collapsed.includes(id);
  return `<div class="card dash-sec ${isCollapsed ? 'collapsed' : ''} ${extraClass}" data-sec="${id}">
    <div class="card-head">
      <button class="sec-toggle" type="button" data-collapse="${id}" aria-expanded="${!isCollapsed}">
        <span class="card-title">${tile ? `<span class="tile ${tile}">${icon(SECTIONS[id][0], 18)}</span>` : ''}<span><h2>${title}</h2>${sub && !isCollapsed ? `<span class="muted small">${sub}</span>` : ''}</span></span>
      </button>
      <span class="sec-right">${isCollapsed ? '' : right}<button class="icon-btn chev" type="button" data-collapse="${id}" aria-label="${isCollapsed ? t('Покажи') : t('Свий')}">${icon(isCollapsed ? 'chevDown' : 'chevUp', 18)}</button></span>
    </div>
    ${isCollapsed ? '' : `<div class="sec-body">${body}</div>`}
  </div>`;
}

/** Секция без карта (заглавие + съдържание), напр. предстоящите плащания. */
function plain(id, title, count, body) {
  const { hidden, collapsed } = getPrefs();
  if (hidden.includes(id)) return '';
  const isCollapsed = collapsed.includes(id);
  return `<div class="dash-sec plain ${isCollapsed ? 'collapsed' : ''}" data-sec="${id}">
    <button class="section-title sec-toggle" type="button" data-collapse="${id}" aria-expanded="${!isCollapsed}">
      <h2>${title}</h2><span class="muted small">${count ?? ''}</span><span class="chev">${icon(isCollapsed ? 'chevDown' : 'chevUp', 18)}</span>
    </button>
    ${isCollapsed ? '' : body}
  </div>`;
}

/* ---------------- Рисуване ---------------- */

function draw(el) {
  const { d, budgets, health, patterns, recent, today } = cache;
  const prefs = getPrefs();
  const spentBy = Object.fromEntries(d.byCategory.map(c => [c.category, c.total]));
  const top = d.byCategory.find(c => c.category !== 'housing') || d.byCategory[0];
  const p = d.projection;
  const insights = showAllInsights ? d.insights : d.insights.slice(0, 3);
  const show = id => !prefs.hidden.includes(id);
  const open = id => show(id) && !prefs.collapsed.includes(id);

  const heroHtml = show('hero') ? `
    <div class="grid hero-row">
      <div class="card hero">
        <div>
          <div class="label">${icon('wallet', 15)} ${t('Баланс за {m}', { m: esc(d.monthLabel) })}</div>
          <div class="amount num" data-count="${d.balance}" data-format="eur">${eur(d.balance)}</div>
          ${p ? `<div class="label" style="margin-top:6px">${icon('trend', 14)} ${t('В края на месеца:')} <b class="num" style="color:#fff">${eur(p.endBalance)}</b></div>` : ''}
        </div>
        ${d.income > 0 ? `<div style="display:grid;gap:6px;font-size:.8rem;color:rgba(255,255,255,.82)">
          <div style="display:flex;justify-content:space-between"><span>${d.expenses > d.income ? t('Разходите са повече от приходите') : t('Похарчени от приходите')}</span><b class="num">${d.expenses > d.income ? '' : Math.round(d.expenses / d.income * 100) + '%'}</b></div>
          <div class="bar"><i style="width:${Math.min(100, d.expenses / d.income * 100)}%"></i></div></div>` : ''}
        <div class="row">
          <div class="pill"><small>${icon('down', 13)} ${t('Приходи')}</small><b class="num">${eur(d.income)}</b></div>
          <div class="pill"><small>${icon('up', 13)} ${t('Разходи')}</small><b class="num">${eur(d.expenses)}</b></div>
        </div>
      </div>
      ${today ? todayCard(today) : `<div class="card">${emptyState('calendar', t('Сумата за деня се вижда за текущия месец.'))}</div>`}
    </div>` : '';

  const hiddenCount = prefs.hidden.length;

  el.innerHTML = `
    <div class="page-head">
      <div>
        <div class="eyebrow">${greeting()}</div>
        <h1>${t('Финансов преглед')}</h1>
      </div>
      <div class="head-actions">
        <div class="month-nav">
          <button class="icon-btn" id="prev-month" aria-label="${t('Предишен месец')}">${icon('left', 18)}</button>
          <b>${esc(monthLabel(month))}</b>
          <button class="icon-btn" id="next-month" aria-label="${t('Следващ месец')}" ${d.isCurrent ? 'disabled style="opacity:.3"' : ''}>${icon('right', 18)}</button>
        </div>
        <button class="icon-btn" id="customize" title="${t('Подреди таблото')}" aria-label="${t('Подреди таблото')}">${icon('sliders', 18)}</button>
      </div>
    </div>

    ${heroHtml}

    ${today?.upcoming.length ? plain('upcoming', t('Предстоящи 7 дни'), today.upcoming.length, `
    <div class="hscroll">${today.upcoming.map(u => `
      <div class="up-card">
        <span class="when ${u.inDays <= 2 ? 'soon' : ''}">${u.inDays === 1 ? t('Утре') : t('След {n} дни', { n: u.inDays })} · ${fmtDate(u.date).slice(0, 5)}</span>
        <div style="display:flex;align-items:center;gap:10px">${catTile(u.category, 34)}<b style="font-size:.88rem;line-height:1.2">${esc(u.description)}</b></div>
        <b class="num ${u.type}">${u.type === 'income' ? '+' : '−'}${eur(u.amount)}</b>
      </div>`).join('')}
    </div>`) : ''}

    ${patterns.length ? card('hidden_subs', { tile: 'violet', title: t('Скрит абонамент'), sub: t('Еднаква сума през ~30 дни') }, `
      <div class="grid" style="gap:10px">${patterns.map((s, i) => `
        <div class="discover">
          ${catTile(s.category, 40)}
          <div class="txt"><b>${esc(s.description)}</b> · ${t('{a} около {d}-о число', { a: eur(s.amount), d: s.day_of_month })}
            <div class="muted small">${t('{n} пъти · {y} на година', { n: s.occurrences, y: eur(s.yearly) })}</div></div>
          <button class="btn small primary" data-accept="${i}">${icon('plus', 15)} ${t('Добави')}</button>
        </div>`).join('')}</div>`) : ''}

    <div class="grid side">
      ${card('insights', { tile: 'amber', title: t('Съвети'), right: `<span class="muted">${d.insights.length}</span>` }, `
        <div class="insights">
          ${d.isCurrent
            ? (d.insights.length ? insights.map(insightHtml).join('') : emptyState('check', t('Всичко е наред – няма предупреждения.')))
            : emptyState('info', t('Съветите са за текущия месец.'))}
        </div>
        ${d.isCurrent && d.insights.length > 3 ? `<button class="btn ghost block" id="more-insights" style="margin-top:6px">${showAllInsights ? t('Покажи по-малко') : t('Виж всички ({n})', { n: d.insights.length })}</button>` : ''}`)}
      <div class="grid" style="align-content:start">
        ${card('health', { tile: 'green', title: t('Финансово здраве'), sub: t('последните 3 месеца') },
          health.score === null ? emptyState('shield', esc(health.message)) : `
          <div class="health">
            ${gauge(health.score, health.grade)}
            <div>${health.components.map(c => `
              <div class="comp" title="${esc(c.tip)} (${t('{p} от {m} точки', { p: c.points, m: c.max })})">
                <div class="top"><b>${esc(c.label)}</b><span class="muted num">${esc(c.value)}</span></div>
                <div class="mini-bar"><i style="width:${c.points / c.max * 100}%"></i></div>
              </div>`).join('')}
            </div>
          </div>`)}
        ${card('limits', { tile: 'blue', title: t('Лимити'), right: `<a href="#/forecast" class="small">${t('Промени')}</a>` },
          budgets.length ? budgets.map(b => {
            const c = categoryById(b.category);
            const spent = spentBy[b.category] || 0;
            const pct = Math.round(spent / b.monthly_limit * 100);
            return `<div class="budget-row">
              <div class="top"><span>${catTile(b.category, 28)} ${esc(c.label)}</span><span class="num"><b>${eur(spent)}</b> <span class="muted">/ ${eur(b.monthly_limit)}</span></span></div>
              ${progressBar(pct)}
            </div>`;
          }).join('') : emptyState('target', t('Няма лимити. Задай ги от „Прогноза“.')))}
      </div>
    </div>

    ${plain('kpis', t('Показатели'), '', `<div class="grid kpis">
      ${kpi('green', 'pie', t('Спестени'), d.savingsRate !== null ? `${d.savingsRate}%` : '—', t('цел: 20%'))}
      ${kpi('blue', 'calendar', t('Средно на ден'), p ? eur(p.dailyVariable) : eur(d.expenses / 30), t('без фиксираните'))}
      ${kpi('amber', 'zap', t('Най-голям разход'), top ? esc(top.label) : '—', top ? eur(top.total) : '')}
      ${kpi('violet', 'trend', t('Очаквани разходи'), p ? eur(p.endExpenses) : eur(d.expenses), p ? t('до края · {n} дни', { n: p.daysLeft }) : t('за месеца'))}
    </div>`)}

    <div class="grid two">
      ${card('categories', { title: t('Разходи по категории') },
        d.byCategory.length ? '<div class="chart-box"><canvas id="ch-cat"></canvas></div>' : emptyState('pie', t('Няма разходи за този месец.')))}
      ${card('cumulative', { title: t('Натрупани разходи'), right: `<span class="muted small">${p ? t('с прогноза') : ''}</span>` },
        '<div class="chart-box"><canvas id="ch-cum"></canvas></div>')}
    </div>

    <div class="grid side">
      ${card('trend', { title: t('Последните 12 месеца') }, '<div class="chart-box tall"><canvas id="ch-trend"></canvas></div>')}
      ${card('recent', { title: t('Последни записи'), right: `<a href="#/transactions" class="small">${t('Всички')}</a>` },
        recent.length ? `<div class="tx-list" style="border:none;box-shadow:none;margin:0 -6px">${recent.slice(0, 6).map((tx, i) => txRow(tx, i)).join('')}</div>` : emptyState('list', t('Няма записи.')))}
    </div>

    ${card('heatmap', { tile: 'green', title: t('Карта на разходите'), sub: t('Всеки квадрат е един ден') }, heatmapHtml(d.heatmap))}

    ${hiddenCount ? `<button class="btn ghost block" id="show-hidden">${icon('eye', 16)} ${t('Скрити секции: {n} · покажи', { n: hiddenCount })}</button>` : ''}
  `;

  el.querySelector('#prev-month').onclick = () => { month = addMonths(month, -1); render(el); };
  el.querySelector('#next-month').onclick = () => { if (!d.isCurrent) { month = addMonths(month, 1); render(el); } };
  el.querySelector('#more-insights')?.addEventListener('click', () => { showAllInsights = !showAllInsights; draw(el); });
  el.querySelector('#customize').addEventListener('click', () => openCustomize(el));
  el.querySelector('#show-hidden')?.addEventListener('click', () => openCustomize(el));
  el.querySelectorAll('[data-tx]').forEach(b => b.addEventListener('click', () => openEditSheet(recent[Number(b.dataset.tx)])));
  el.querySelectorAll('[data-collapse]').forEach(b => b.addEventListener('click', e => {
    if (e.target.closest('a')) return; // връзките в заглавието работят нормално
    toggleIn('collapsed', b.dataset.collapse);
    draw(el);
  }));

  el.querySelectorAll('[data-accept]').forEach(b => b.addEventListener('click', async () => {
    const s = patterns[Number(b.dataset.accept)];
    try {
      await api.post('/api/patterns/recurring/accept', s);
      toast(t('„{d}“ е добавен към абонаментите', { d: s.description }));
      render(el);
    } catch (err) { showError(err); }
  }));

  animateCounters(el);
  requestAnimationFrame(() => el.querySelectorAll('circle.val').forEach(c => { c.style.strokeDashoffset = c.dataset.target; }));

  if (open('categories') && d.byCategory.length) categoryDoughnut('ch-cat', d.byCategory);
  if (open('cumulative')) cumulativeLine('ch-cum', d.cumulative);
  if (open('trend')) trendBars('ch-trend', d.trend);
}

/** Лист „Подреди таблото“: превключватели за всяка секция. */
function openCustomize(el) {
  const paint = () => {
    const { hidden } = getPrefs();
    return Object.entries(SECTIONS).map(([id, [ic, title]]) => `
      <label class="switch-row">
        <span class="tile ${hidden.includes(id) ? '' : 'green'}">${icon(ic, 17)}</span>
        <span class="grow">${t(title)}</span>
        <input type="checkbox" class="switch" data-sec-toggle="${id}" ${hidden.includes(id) ? '' : 'checked'}>
      </label>`).join('');
  };
  const s = openSheet({
    title: t('Подреди таблото'),
    body: `<p class="muted small" style="margin-bottom:10px">${t('Изключи секциите, които не ти трябват. Можеш и само да ги свиеш с бутона до заглавието.')}</p>
      <div class="seg" style="margin-bottom:12px">
        <button type="button" data-preset="compact">${t('Компактно')}</button>
        <button type="button" data-preset="all">${t('Покажи всичко')}</button>
        <button type="button" data-preset="collapse">${t('Свий всичко')}</button>
      </div>
      <div class="switch-list">${paint()}</div>`,
    onClose: () => draw(el),
  });
  const list = s.el.querySelector('.switch-list');
  const bind = () => list.querySelectorAll('[data-sec-toggle]').forEach(cb => cb.addEventListener('change', () => {
    toggleIn('hidden', cb.dataset.secToggle, !cb.checked);
    cb.closest('.switch-row').querySelector('.tile').classList.toggle('green', cb.checked);
  }));
  bind();
  s.el.querySelectorAll('[data-preset]').forEach(b => b.addEventListener('click', () => {
    const all = Object.keys(SECTIONS);
    if (b.dataset.preset === 'compact') updatePrefs({ hidden: ['kpis', 'trend', 'heatmap', 'cumulative'], collapsed: ['health', 'limits', 'categories'] });
    if (b.dataset.preset === 'all') updatePrefs({ hidden: [], collapsed: [] });
    if (b.dataset.preset === 'collapse') updatePrefs({ collapsed: all.filter(id => id !== 'hero') });
    list.innerHTML = paint();
    bind();
  }));
}

/* ---------------- Компоненти ---------------- */

/** Картата „Можеш да харчиш днес“. */
function todayCard(td) {
  const s = td.safe;
  const used = s.dailyAllowance > 0 ? Math.min(100, s.spentToday / s.dailyAllowance * 100) : 100;
  const size = 64, stroke = 7, r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const statusText = {
    ok: `${t('Свободни до края на месеца:')} <b class="num">${eur(s.freeForMonth)}</b>`,
    tight: t('Днес вече си над дневната сума – утре ще е по-малко.'),
    over: t('Този месец парите са изчерпани. Пести до заплатата.'),
  }[s.status];
  return `<div class="card">
    <div class="card-head">
      <div class="card-title"><span class="tile green">${icon('wallet', 18)}</span><div><h2>${t('Можеш да харчиш днес')}</h2><div class="muted small">${t('остават {n} дни · {s} отиват за спестяване', { n: s.daysLeft, s: eur(s.savingsGoal) })}</div></div></div>
    </div>
    <div class="today">
      <div class="ring-wrap">
        <svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--surface-3)" stroke-width="${stroke}"/>
          <circle class="val" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${s.status === 'ok' ? 'var(--primary)' : 'var(--expense)'}" stroke-width="${stroke}" stroke-linecap="round"
            stroke-dasharray="${c}" style="stroke-dashoffset:${c}" data-target="${c * (1 - used / 100)}"/></svg>
        <span>${icon('wallet', 20)}</span>
      </div>
      <div style="min-width:0">
        <div class="big num status-${s.status}">${eur(Math.max(0, s.remainingToday))}</div>
        <div class="muted small">${t('похарчени днес {a} от {b}', { a: eur(s.spentToday), b: eur(s.dailyAllowance) })}</div>
      </div>
    </div>
    <p class="small" style="margin-top:12px;color:var(--text-2)">${statusText}</p>
    ${td.streak ? `<div style="margin-top:12px"><a class="chip" href="#/achievements" style="text-decoration:none">${icon('flame', 15)} ${td.streak === 1 ? t('1 ден подред записваш') : t('{n} дни подред записваш', { n: td.streak })}</a></div>` : ''}
  </div>`;
}

function txRow(tx, i) {
  const c = categoryById(tx.category);
  return `<button class="tx-row" data-tx="${i}" type="button">
    ${catTile(tx.category)}
    <span class="info"><b>${esc(tx.description) || esc(c.label)}</b><span>${relDate(tx.date)} · ${esc(c.label)}</span></span>
    <span class="amt ${tx.type}">${tx.type === 'income' ? '+' : '−'}${eur(tx.amount)}</span>
  </button>`;
}

function kpi(color, ic, label, value, sub) {
  return `<div class="card kpi">
    <div class="top"><span class="label">${label}</span><span class="tile ${color}">${icon(ic, 16)}</span></div>
    <div class="value num">${value}</div>
    <div class="delta muted">${sub}</div>
  </div>`;
}

/** Кръгов индикатор за индекса на финансово здраве. */
function gauge(score, grade) {
  const size = 150, stroke = 14, r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const color = score >= 80 ? '#10b981' : score >= 60 ? '#0ea5e9' : score >= 40 ? '#f59e0b' : '#e11d48';
  return `<div class="gauge">
    <svg viewBox="0 0 ${size} ${size}">
      <defs><linearGradient id="gaugeGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="#6366f1"/></linearGradient></defs>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--surface-3)" stroke-width="${stroke}"/>
      <circle class="val" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="url(#gaugeGrad)" stroke-width="${stroke}" stroke-linecap="round"
        stroke-dasharray="${c}" style="stroke-dashoffset:${c}" data-target="${c * (1 - score / 100)}"/>
    </svg>
    <div class="center"><div><div class="score" data-count="${score}">${score}</div><div class="grade">${esc(grade)}</div></div></div>
  </div>`;
}

/**
 * Топлинна карта (като в GitHub): колони = седмици, редове = дни (пон–нед).
 * Нивата на цвета са по квартили на дневните разходи.
 * На телефон картата се превърта хоризонтално и започва от последните седмици.
 */
function heatmapHtml(data) {
  const map = Object.fromEntries(data.map(x => [x.date, x.total]));
  const values = data.map(x => x.total).sort((a, b) => a - b);
  const q = k => values.length ? values[Math.floor((values.length - 1) * k)] : 0;
  const [q1, q2, q3] = [q(0.25), q(0.5), q(0.75)];
  const level = v => (!v ? 0 : v <= q1 ? 1 : v <= q2 ? 2 : v <= q3 ? 3 : 4);
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const start = new Date(today);
  start.setDate(start.getDate() - 7 * 52);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));

  const cells = [];
  const monthsRow = [];
  let lastMonth = -1;
  for (let d = new Date(start), i = 0; d <= today || i % 7 !== 0; d.setDate(d.getDate() + 1), i++) {
    const key = iso(d);
    if (i % 7 === 0) {
      const m = d.getMonth();
      monthsRow.push(m !== lastMonth ? monthShortOnly(key.slice(0, 7)) : '');
      lastMonth = m;
    }
    if (d > today) { cells.push('<i class="out"></i>'); continue; }
    const v = map[key] || 0;
    cells.push(`<i data-l="${level(v)}" title="${fmtDate(key)}: ${v ? eur(v) : t('без разходи')}"></i>`);
  }
  const total = values.reduce((a, b) => a + b, 0);
  return `<div class="heatmap-wrap"><div>
      <div class="heat-months">${monthsRow.map(m => `<span>${m}</span>`).join('')}</div>
      <div class="heatmap">${cells.join('')}</div>
    </div></div>
    <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px">
      <span class="muted small">${t('{n} дни с разходи · {s}', { n: values.length, s: eur(total) })}</span>
      <div class="heat-legend">${t('По-малко')} ${[0, 1, 2, 3, 4].map(l => `<i style="background:${l === 0 ? 'var(--surface-3)' : l === 4 ? 'var(--primary-strong)' : `color-mix(in srgb, var(--primary) ${[0, 30, 55, 80][l]}%, var(--surface-3))`}"></i>`).join('')} ${t('Повече')}</div>
    </div>`;
}
