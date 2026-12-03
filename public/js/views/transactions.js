/**
 * views/transactions.js – всички записи, групирани по дни (като в банковите приложения).
 * Докосване на запис → лист за редакция/изтриване. Бутонът „+“ добавя нов.
 */

import { api, getCategories, categoryById } from '../api.js';
import { icon } from '../icons.js';
import { eur, esc, relDate, catTile, currentMonthStr, monthLabel, addMonths, emptyState, categoryOptions } from '../ui.js';
import { openEditSheet, openAddSheet } from '../actions.js';
import { t } from '../i18n.js';

const filters = { month: currentMonthStr(), type: '', category: '', q: '' };
const WEEKDAYS = [t('неделя'), t('понеделник'), t('вторник'), t('сряда'), t('четвъртък'), t('петък'), t('събота')];

export async function render(el) {
  const categories = await getCategories();

  el.innerHTML = `
    <div class="page-head">
      <div><div class="eyebrow desktop-only">${icon('list', 14)} ${t('Общ преглед')}</div><h1>${t('Записи')}</h1></div>
      <div style="display:flex;gap:8px">
        <a class="btn desktop-only" href="/api/export.csv" download>${icon('download', 16)} Excel</a>
        <button class="btn primary desktop-only" data-add>${icon('plus', 16)} ${t('Добави')}</button>
      </div>
    </div>

    <div class="month-nav" style="justify-content:space-between">
      <button class="icon-btn" data-m="-1" aria-label="${t('Предишен месец')}">${icon('left', 18)}</button>
      <b>${filters.month ? esc(monthLabel(filters.month)) : t('Всички месеци')}</b>
      <button class="icon-btn" data-m="1" aria-label="${t('Следващ месец')}" ${filters.month >= currentMonthStr() ? 'disabled style="opacity:.3"' : ''}>${icon('right', 18)}</button>
    </div>

    <div class="grid kpis" style="grid-template-columns:repeat(2,minmax(0,1fr));margin-top:12px" id="summary"></div>

    <div class="input-with-btn" style="margin-top:12px">
      <input id="q" type="search" placeholder="${t('Търси по описание…')}" value="${esc(filters.q)}" aria-label="${t('Търсене')}">
      <span class="icon-btn" style="pointer-events:none">${icon('search', 18)}</span>
    </div>
    <div class="chips" style="margin-top:10px" id="type-chips">
      <button class="chip ${!filters.type ? 'active' : ''}" data-type="">${t('Всички')}</button>
      <button class="chip ${filters.type === 'expense' ? 'active' : ''}" data-type="expense">${t('Разходи')}</button>
      <button class="chip ${filters.type === 'income' ? 'active' : ''}" data-type="income">${t('Приходи')}</button>
      <select id="cat" class="chip" style="min-height:38px;width:auto;padding:6px 34px 6px 14px" aria-label="${t('Категория')}">
        <option value="">${t('Всички категории')}</option>
        ${categoryOptions(categories, 'expense', filters.category)}
        ${categoryOptions(categories, 'income', filters.category)}
      </select>
    </div>

    <div id="list" style="margin-top:6px"></div>`;

  const listEl = el.querySelector('#list');

  async function loadList() {
    const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
    const items = await api.get(`/api/transactions?${qs}`);
    const inc = items.filter(tx => tx.type === 'income').reduce((s, tx) => s + tx.amount, 0);
    const exp = items.filter(tx => tx.type === 'expense').reduce((s, tx) => s + tx.amount, 0);
    el.querySelector('#summary').innerHTML = `
      <div class="card kpi"><div class="top"><span class="label">${t('Приходи')}</span><span class="tile green">${icon('down', 16)}</span></div><div class="value num income">${eur(inc)}</div></div>
      <div class="card kpi"><div class="top"><span class="label">${t('Разходи')}</span><span class="tile red">${icon('up', 16)}</span></div><div class="value num expense">${eur(exp)}</div></div>`;

    if (!items.length) {
      listEl.innerHTML = `<div class="card" style="margin-top:12px">${emptyState('search', t('Няма записи по тези критерии.'))}</div>`;
      return;
    }

    // Групиране по дата
    const groups = [];
    for (const tx of items) {
      const g = groups[groups.length - 1];
      if (g && g.date === tx.date) g.items.push(tx); else groups.push({ date: tx.date, items: [tx] });
    }
    let idx = 0;
    const flat = [];
    listEl.innerHTML = groups.map(g => {
      const net = g.items.reduce((s, tx) => s + (tx.type === 'income' ? tx.amount : -tx.amount), 0);
      const wd = WEEKDAYS[new Date(g.date + 'T12:00:00').getDay()];
      return `<div class="day-head"><span>${relDate(g.date)} · ${wd}</span><span class="num ${net >= 0 ? 'income' : ''}">${net >= 0 ? '+' : '−'}${eur(Math.abs(net))}</span></div>
        <div class="tx-list">${g.items.map(tx => {
          flat.push(tx);
          const c = categoryById(tx.category);
          return `<button class="tx-row" type="button" data-i="${idx++}">
            ${catTile(tx.category)}
            <span class="info"><b>${esc(tx.description) || esc(c.label)}</b>
              <span>${esc(c.label)}${tx.source === 'recurring' ? ` · <span class="badge">${icon('repeat', 10)} ${t('авто')}</span>` : ''}${tx.source === 'receipt' ? ` · <span class="badge violet">${icon('scan', 10)} ${t('бележка')}</span>` : ''}</span></span>
            <span class="amt ${tx.type}">${tx.type === 'income' ? '+' : '−'}${eur(tx.amount)}</span>
          </button>`;
        }).join('')}</div>`;
    }).join('');
    listEl.querySelectorAll('[data-i]').forEach(b => b.addEventListener('click', () => openEditSheet(flat[Number(b.dataset.i)])));
  }

  el.querySelectorAll('[data-m]').forEach(b => b.addEventListener('click', () => {
    filters.month = addMonths(filters.month || currentMonthStr(), Number(b.dataset.m));
    render(el);
  }));
  el.querySelector('[data-add]')?.addEventListener('click', () => openAddSheet());
  el.querySelectorAll('#type-chips [data-type]').forEach(b => b.addEventListener('click', () => {
    filters.type = b.dataset.type;
    el.querySelectorAll('#type-chips [data-type]').forEach(x => x.classList.toggle('active', x === b));
    loadList();
  }));
  el.querySelector('#cat').addEventListener('change', e => { filters.category = e.target.value; loadList(); });
  let timer;
  el.querySelector('#q').addEventListener('input', e => {
    filters.q = e.target.value;
    clearTimeout(timer);
    timer = setTimeout(loadList, 300);
  });

  await loadList();
}
