/**
 * views/investments.js – Инвестиции.
 *
 *  1. Портфейл: обща стойност, вложени пари, печалба/загуба, разпределение по вид.
 *  2. Позиции: акции, фондове (ETF), крипто, депозити, облигации, злато.
 *     Текущата цена се въвежда ръчно (докосваш позицията → нова цена).
 *     Депозитите растат сами по сложна лихва.
 *  3. Калкулатор на сложната лихва: колко ще имаш след N години, ако влагаш
 *     всеки месец X при Y% годишно. По подразбиране вноската е половината от
 *     средното ти месечно спестяване.
 *
 *  Бъдеща стойност (месечно олихвяване):
 *     FV = P·(1+r)^n + M·((1+r)^n − 1)/r,   r = годишна% / 12,  n = години × 12
 */

import { api } from '../api.js';
import { icon } from '../icons.js';
import { eur, esc, fmtDate, todayStr, toast, showError, emptyState, curSymbol } from '../ui.js';
import { openSheet } from '../sheet.js';
import { growthChart } from '../charts.js';
import { t } from '../i18n.js';

const KIND_ICON = { stock: 'trend', etf: 'pie', crypto: 'coins', deposit: 'wallet', bond: 'file', gold: 'shield', other: 'box' };
let P = null;
const calc = { initial: 0, monthly: null, rate: 7, years: 10 };

const pct = x => `${x > 0 ? '+' : ''}${x.toLocaleString(document.documentElement.lang || 'bg', { maximumFractionDigits: 1 })}%`;

export async function render(el) {
  P = await api.get('/api/investments');
  if (calc.monthly === null) calc.monthly = Math.max(10, Math.round(P.monthlySavings / 2 / 10) * 10);
  draw(el);
}

function draw(el) {
  const T = P.total;
  el.innerHTML = `
    <div class="page-head">
      <div><div class="eyebrow">${icon('coins', 14)} ${t('Планиране')}</div><h1>${t('Инвестиции')}</h1>
        <div class="sub">${t('Акции, фондове, крипто и депозити – на едно място.')}</div></div>
      <button class="btn primary" id="inv-add">${icon('plus', 17)} ${t('Добави')}</button>
    </div>

    <div class="grid side">
      <div class="card inv-summary">
        <div class="muted small" style="font-weight:600">${t('Стойност на портфейла')}</div>
        <div class="inv-big num">${eur(T.value)}</div>
        <div class="inv-sub">
          <span class="chip-delta ${T.profit >= 0 ? 'good' : 'bad'}">${icon(T.profit >= 0 ? 'up' : 'down', 13)} ${eur(Math.abs(T.profit))} · ${pct(T.profitPct)}</span>
          <span class="muted small">${t('вложени {s}', { s: eur(T.cost) })}</span>
        </div>
        ${P.allocation.length ? `
        <div class="alloc-bar">${P.allocation.map(a => `<i style="width:${a.share}%;background:${a.color}" title="${esc(a.label)} ${a.share}%"></i>`).join('')}</div>
        <div class="alloc-legend">${P.allocation.map(a => `<span><i style="background:${a.color}"></i>${esc(a.label)} <b>${a.share}%</b></span>`).join('')}</div>` : ''}
      </div>
      <div class="card">
        <div class="card-head"><div class="card-title"><span class="tile green">${icon('trend', 18)}</span><h2>${t('Накратко')}</h2></div></div>
        ${P.items.length ? `
        <div class="inv-facts">
          ${P.best ? `<div><small>${t('Най-добра позиция')}</small><b>${esc(P.best.name)}</b><span class="income">${pct(P.best.profitPct)}</span></div>` : ''}
          ${P.worst ? `<div><small>${t('Най-слаба позиция')}</small><b>${esc(P.worst.name)}</b><span class="${P.worst.profitPct >= 0 ? 'income' : 'expense'}">${pct(P.worst.profitPct)}</span></div>` : ''}
          <div><small>${t('Брой позиции')}</small><b>${P.items.length}</b><span class="muted">${t('{n} вида', { n: P.allocation.length })}</span></div>
        </div>
        ${P.allocation[0]?.share > 50 ? `<p class="small expense" style="margin-top:10px">${t('Над половината от парите са в един вид – разпредели ги, за да намалиш риска.')}</p>` : `<p class="small muted" style="margin-top:10px">${t('Разпределението е балансирано.')}</p>`}`
        : emptyState('coins', t('Добави първата си инвестиция – акция, фонд, крипто или депозит.'))}
      </div>
    </div>

    ${P.items.length ? `
    <div class="section-title"><h2>${t('Позиции')}</h2><span class="muted small">${t('докосни, за да обновиш цената')}</span></div>
    <div class="tx-list">${P.items.map((i, k) => `
      <button class="tx-row" type="button" data-i="${k}">
        <span class="tile" style="background:${i.color}1f;color:${i.color}">${icon(KIND_ICON[i.kind] || 'box', 18)}</span>
        <span class="info"><b>${esc(i.name)}</b><span>${esc(i.kindLabel)} · ${i.kind === 'deposit' || i.kind === 'bond' ? (i.rate ? `${i.rate}% ${t('годишно')}` : '') : `${+i.quantity.toFixed(6)} × ${eur(i.current_price ?? i.buy_price)}`}</span></span>
        <span class="inv-right"><b class="num">${eur(i.value)}</b><small class="${i.profit >= 0 ? 'income' : 'expense'}">${pct(i.profitPct)}</small></span>
      </button>`).join('')}
    </div>` : ''}

    <div class="card" style="margin-top:12px">
      <div class="card-head"><div class="card-title"><span class="tile violet">${icon('sliders', 18)}</span>
        <div><h2>${t('Калкулатор на сложната лихва')}</h2><div class="muted small">${t('Колко ще имаш, ако влагаш редовно')}</div></div></div></div>
      <div class="seg" style="margin-bottom:12px">
        <button type="button" data-rate="3">${t('Депозит')} 3%</button>
        <button type="button" data-rate="4.5">${t('Облигации')} 4,5%</button>
        <button type="button" data-rate="7">ETF 7%</button>
      </div>
      <div class="calc-grid">
        <label>${t('Начална сума')} (${curSymbol()})<input name="initial" inputmode="decimal" value="${calc.initial}"></label>
        <label>${t('Всеки месец')} (${curSymbol()})<input name="monthly" inputmode="decimal" value="${calc.monthly}"></label>
        <label>${t('Годишна доходност')} (%)<input name="rate" inputmode="decimal" value="${calc.rate}"></label>
        <label>${t('Години')}: <b id="yrs">${calc.years}</b><input type="range" name="years" min="1" max="40" value="${calc.years}"></label>
      </div>
      <div class="calc-out">
        <div><small>${t('Ще имаш')}</small><b class="num" id="c-final"></b></div>
        <div><small>${t('Вложени')}</small><b class="num" id="c-paid"></b></div>
        <div><small>${t('Лихва')}</small><b class="num income" id="c-gain"></b></div>
      </div>
      <div class="chart-box short" style="margin-top:12px"><canvas id="ch-growth"></canvas></div>
      ${P.monthlySavings > 0 ? `<p class="small muted" style="margin-top:8px">${t('Средно спестяваш {s} на месец – вноската по подразбиране е половината от тях.', { s: eur(P.monthlySavings) })}</p>` : ''}
    </div>
    <p class="small muted" style="margin:14px 4px 0">${t('Цените се въвеждат ръчно. Миналата доходност не гарантира бъдеща – това не е инвестиционен съвет.')}</p>`;

  el.querySelector('#inv-add').onclick = () => openForm(el);
  el.querySelectorAll('[data-i]').forEach(b => b.onclick = () => openForm(el, P.items[Number(b.dataset.i)]));
  const num = v => Number(String(v).replace(/\s/g, '').replace(',', '.')) || 0;
  const recalc = () => {
    const r = calc.rate / 100 / 12, n = calc.years * 12;
    const series = [], paid = [];
    let value = calc.initial;
    for (let m = 0; m <= n; m++) {
      if (m > 0) value = value * (1 + r) + calc.monthly;
      if (m % 12 === 0) { series.push(Math.round(value)); paid.push(Math.round(calc.initial + calc.monthly * m)); }
    }
    const final = series[series.length - 1], spent = paid[paid.length - 1];
    el.querySelector('#c-final').textContent = eur(final);
    el.querySelector('#c-paid').textContent = eur(spent);
    el.querySelector('#c-gain').textContent = `+${eur(final - spent)}`;
    el.querySelector('#yrs').textContent = calc.years;
    el.querySelectorAll('[data-rate]').forEach(b => b.classList.toggle('active', Number(b.dataset.rate) === calc.rate));
    growthChart('ch-growth', paid, series);
  };
  el.querySelectorAll('.calc-grid input').forEach(inp => inp.addEventListener('input', () => {
    calc[inp.name] = inp.name === 'years' ? Number(inp.value) : num(inp.value);
    recalc();
  }));
  el.querySelectorAll('[data-rate]').forEach(b => b.onclick = () => {
    calc.rate = Number(b.dataset.rate);
    el.querySelector('[name=rate]').value = String(calc.rate).replace('.', ',');
    recalc();
  });
  recalc();
}

/** Лист за добавяне/редакция на позиция. */
function openForm(el, item = null) {
  const kinds = P.kinds;
  const s = openSheet({
    title: item ? item.name : t('Нова инвестиция'),
    body: `<form class="form" id="inv-form">
      <label>${t('Име')}<input name="name" maxlength="80" required value="${esc(item?.name || '')}" placeholder="${t('напр. Световен индексен фонд')}"></label>
      <label>${t('Вид')}<select name="kind">${kinds.map(k => `<option value="${k.id}" ${k.id === (item?.kind || 'etf') ? 'selected' : ''}>${esc(k.label)}</option>`).join('')}</select></label>
      <div class="form row" data-units>
        <label>${t('Количество')}<input name="quantity" inputmode="decimal" value="${item ? +item.quantity.toFixed(8) : '1'}"></label>
        <label>${t('Цена при покупка')} (${curSymbol()})<input name="buy_price" inputmode="decimal" required value="${item ? item.buy_price : ''}"></label>
      </div>
      <label data-price>${t('Текуща цена')} (${curSymbol()})<input name="current_price" inputmode="decimal" value="${item?.current_price ?? ''}" placeholder="${t('ако е празно – цената при покупка')}"></label>
      <label data-rate hidden>${t('Годишна лихва')} (%)<input name="rate" inputmode="decimal" value="${item?.rate ?? ''}"></label>
      <label>${t('Дата на покупка')}<input name="buy_date" type="date" max="${todayStr()}" value="${item?.buy_date || todayStr()}"></label>
      ${item ? `<div class="inv-detail"><span>${t('Стойност')}: <b>${eur(item.value)}</b></span><span>${t('Печалба')}: <b class="${item.profit >= 0 ? 'income' : 'expense'}">${eur(item.profit)}</b></span>${item.cagr !== null ? `<span>${t('Годишно')}: <b>${pct(item.cagr)}</b></span>` : ''}<span class="muted">${t('от {d}', { d: fmtDate(item.buy_date) })}</span></div>` : ''}
      <button class="btn primary block" type="submit">${icon('check', 17)} ${item ? t('Запази') : t('Добави')}</button>
      ${item ? `<button class="btn danger ghost block" type="button" data-del>${icon('trash', 16)} ${t('Изтрий')}</button>` : ''}
    </form>`,
  });
  const f = s.el.querySelector('#inv-form');
  const syncKind = () => {
    const k = f.kind.value;
    const interest = k === 'deposit' || k === 'bond';
    s.el.querySelector('[data-rate]').hidden = !interest;
    s.el.querySelector('[data-price]').hidden = k === 'deposit';
    s.el.querySelector('[data-units] label:first-child').hidden = k === 'deposit';
    if (k === 'deposit') f.quantity.value = '1';
  };
  f.kind.addEventListener('change', syncKind);
  syncKind();
  if (item) setTimeout(() => f.current_price?.focus(), 80);
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const val = x => String(x).replace(',', '.').trim();
    const body = {
      name: f.name.value, kind: f.kind.value, quantity: val(f.quantity.value) || 1, buy_price: val(f.buy_price.value),
      current_price: val(f.current_price.value), rate: val(f.rate.value), buy_date: f.buy_date.value,
    };
    try {
      P = item ? await api.put(`/api/investments/${item.id}`, body) : await api.post('/api/investments', body);
      s.close();
      toast(item ? t('Запазено') : t('Инвестицията е добавена'));
      draw(el);
    } catch (err) { showError(err); }
  });
  s.el.querySelector('[data-del]')?.addEventListener('click', async e => {
    if (e.target.dataset.confirm !== '1') { e.target.dataset.confirm = '1'; e.target.textContent = t('Сигурен ли си?'); return; }
    try { P = await api.del(`/api/investments/${item.id}`); s.close(); draw(el); } catch (err) { showError(err); }
  });
}
