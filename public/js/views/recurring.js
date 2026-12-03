/**
 * views/recurring.js – повтарящи се плащания (наем, абонаменти, заплата).
 * Те се добавят автоматично всеки месец на зададения ден.
 */

import { api, getCategories } from '../api.js';
import { eur, curSymbol, esc, catChip, catTile, categoryOptions, toast, showError, emptyState } from '../ui.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

export async function render(el) {
  const [items, categories] = await Promise.all([api.get('/api/recurring'), getCategories()]);
  const active = items.filter(r => r.active);
  const monthlyIn = active.filter(r => r.type === 'income').reduce((s, r) => s + r.amount, 0);
  const monthlyOut = active.filter(r => r.type === 'expense').reduce((s, r) => s + r.amount, 0);

  el.innerHTML = `
    <div class="page-head"><div><div class="eyebrow">${icon('repeat', 14)} ${t('Планиране')}</div><h1>${t('Абонаменти')}</h1>
      <div class="sub">${t('Повтарящите се плащания и приходи се добавят сами всеки месец.')}</div></div></div>

    <div class="grid kpis">
      <div class="card kpi"><div class="top"><span class="label">${t('Фиксирани приходи')}</span><span class="tile green">${icon('down', 17)}</span></div><div class="value income num">${eur(monthlyIn)}</div></div>
      <div class="card kpi"><div class="top"><span class="label">${t('Фиксирани разходи')}</span><span class="tile red">${icon('up', 17)}</span></div><div class="value expense num">${eur(monthlyOut)}</div></div>
      <div class="card kpi"><div class="top"><span class="label">${t('Остават за месеца')}</span><span class="tile blue">${icon('wallet', 17)}</span></div><div class="value num">${eur(monthlyIn - monthlyOut)}</div></div>
      <div class="card kpi"><div class="top"><span class="label">${t('Разходи на година')}</span><span class="tile amber">${icon('calendar', 17)}</span></div><div class="value num">${eur(monthlyOut * 12)}</div></div>
    </div>

    <div class="grid side">
      <div>
        ${items.length ? `<div class="tx-list">${items.map(r => `
          <div class="tx-row" style="cursor:default;${r.active ? '' : 'opacity:.55'}">
            ${catTile(r.category)}
            <span class="info"><b>${esc(r.description)}</b><span>${t('на {d}-о число', { d: r.day_of_month })}${r.active ? '' : t(' · пауза')}</span></span>
            <span class="amt ${r.type}">${r.type === 'income' ? '+' : '−'}${eur(r.amount)}</span>
            <button class="icon-btn" data-toggle="${r.id}" title="${r.active ? t('Пауза') : t('Включи')}" aria-label="${r.active ? t('Пауза') : t('Включи')}">${icon(r.active ? 'pause' : 'play', 16)}</button>
            <button class="icon-btn danger" data-del="${r.id}" title="${t('Изтрий')}" aria-label="${t('Изтрий')}">${icon('trash', 17)}</button>
          </div>`).join('')}
        </div>` : `<div class="card">${emptyState('repeat', t('Няма повтарящи се плащания.'))}</div>`}
      </div>

      <div class="card">
        <div class="card-head"><div class="card-title"><span class="tile green">${icon('plus', 18)}</span><h2>${t('Ново повтарящо се')}</h2></div></div>
        <form id="rec-form" class="form">
          <label>${t('Тип')}<select name="type">
            <option value="expense">${t('Разход')}</option><option value="income">${t('Приход')}</option>
          </select></label>
          <label>${t('Описание')}<input name="description" maxlength="100" placeholder="${t('напр. Наем, Netflix, Заплата')}" required></label>
          <label>${t('Категория')}<select name="category">${categoryOptions(categories, 'expense')}</select></label>
          <div class="form row">
            <label>${t('Сума')} (${curSymbol()})<input name="amount" inputmode="decimal" required></label>
            <label>${t('Ден от месеца')}<input name="day_of_month" type="number" min="1" max="31" value="1" required></label>
          </div>
          <button class="btn primary block" type="submit">${icon('plus', 18)} ${t('Добави')}</button>
        </form>
      </div>
    </div>`;

  const form = el.querySelector('#rec-form');
  form.type.addEventListener('change', () => {
    form.category.innerHTML = categoryOptions(categories, form.type.value);
  });
  // Автоматично предлагане на категория и тук.
  let timer;
  form.description.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const s = await api.get(`/api/categorize?type=${form.type.value}&text=${encodeURIComponent(form.description.value)}`).catch(() => null);
      if (s?.confidence) form.category.value = s.category;
    }, 300);
  });

  form.addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await api.post('/api/recurring', {
        type: form.type.value,
        description: form.description.value,
        category: form.category.value,
        amount: form.amount.value.replace(',', '.'),
        day_of_month: Number(form.day_of_month.value),
      });
      toast(t('Добавено'));
      render(el);
    } catch (err) { showError(err); }
  });

  el.querySelectorAll('[data-toggle]').forEach(b => b.onclick = async () => {
    const r = items.find(x => x.id === Number(b.dataset.toggle));
    try {
      await api.put(`/api/recurring/${r.id}`, { active: r.active ? 0 : 1 });
      render(el);
    } catch (err) { showError(err); }
  });

  el.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (b.dataset.confirm !== '1') {
      b.dataset.confirm = '1';
      b.innerHTML = `<span class="small expense" style="font-weight:600">${t('Изтрий?')}</span>`;
      return;
    }
    try {
      await api.del(`/api/recurring/${b.dataset.del}`);
      toast(t('Изтрито. Вече създадените записи остават.'));
      render(el);
    } catch (err) { showError(err); }
  });
}
