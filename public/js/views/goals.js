/**
 * views/goals.js – спестовни цели с кръгови индикатори за прогреса.
 */

import { api } from '../api.js';
import { icon } from '../icons.js';
import { eur, curSymbol, esc, fmtDate, todayStr, toast, showError, ring, emptyState } from '../ui.js';
import { t } from '../i18n.js';

export async function render(el) {
  const goals = await api.get('/api/goals');
  const totalTarget = goals.reduce((s, g) => s + g.target_amount, 0);
  const totalSaved = goals.reduce((s, g) => s + g.saved_amount, 0);
  const perMonth = goals.filter(g => !g.done && !g.overdue).reduce((s, g) => s + g.perMonth, 0);

  el.innerHTML = `
    <div class="page-head"><div><div class="eyebrow">${icon('target', 14)} ${t('Планиране')}</div><h1>${t('Спестовни цели')}</h1>
      <div class="sub">${t('За какво спестяваш и колко трябва да отделяш на месец')}</div></div>
      <a class="btn" href="#/simulator">${icon('sliders', 16)} ${t('Отвори симулатора')}</a></div>

    <div class="grid kpis">
      <div class="card kpi"><div class="top"><span class="label">${t('Спестено общо')}</span><span class="tile green">${icon('wallet', 17)}</span></div>
        <div class="value num">${eur(totalSaved)}</div><div class="delta muted">${t('от {s}', { s: eur(totalTarget) })}</div></div>
      <div class="card kpi"><div class="top"><span class="label">${t('Нужно на месец')}</span><span class="tile violet">${icon('calendar', 17)}</span></div>
        <div class="value num">${eur(perMonth)}</div><div class="delta muted">${t('за всички цели навреме')}</div></div>
      <div class="card kpi"><div class="top"><span class="label">${t('Активни цели')}</span><span class="tile amber">${icon('target', 17)}</span></div>
        <div class="value num">${goals.filter(g => !g.done).length}</div><div class="delta muted">${t('{n} постигнати', { n: goals.filter(g => g.done).length })}</div></div>
    </div>

    <div class="grid two">
      ${goals.length ? goals.map(goalCard).join('') : `<div class="card">${emptyState('target', t('Още нямаш цели. Добави първата отдолу!'))}</div>`}
    </div>

    <div class="card">
      <div class="card-head"><div class="card-title"><span class="tile green">${icon('plus', 18)}</span><h2>${t('Нова цел')}</h2></div></div>
      <form id="goal-form" class="form row">
        <label>${t('Име')}<input name="name" maxlength="60" placeholder="${t('напр. Нов телефон')}" required></label>
        <label>${t('Сума')} (${curSymbol()})<input name="target_amount" inputmode="decimal" required></label>
        <label>${t('Вече спестени')} (${curSymbol()})<input name="saved_amount" inputmode="decimal" placeholder="0"></label>
        <label>${t('Краен срок')}<input name="deadline" type="date" min="${todayStr()}" required></label>
        <button class="btn primary" type="submit">${icon('check', 16)} ${t('Добави цел')}</button>
      </form>
    </div>`;

  el.querySelector('#goal-form').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    try {
      await api.post('/api/goals', {
        name: f.name.value,
        target_amount: f.target_amount.value.replace(',', '.'),
        saved_amount: f.saved_amount.value.replace(',', '.'),
        deadline: f.deadline.value,
      });
      toast(t('Целта е добавена'));
      render(el);
    } catch (err) { showError(err); }
  });

  el.querySelectorAll('[data-deposit]').forEach(btn => btn.addEventListener('click', async () => {
    const input = el.querySelector(`#dep-${btn.dataset.deposit}`);
    const amount = Number(input.value.replace(',', '.')) * Number(btn.dataset.sign);
    if (!amount) return toast(t('Въведи сума'), 'error');
    try {
      const g = await api.post(`/api/goals/${btn.dataset.deposit}/deposit`, { amount });
      toast(g.done ? t('Целта „{n}“ е постигната!', { n: g.name }) : t('Записано'));
      render(el);
    } catch (err) { showError(err); }
  }));

  el.querySelectorAll('[data-del-goal]').forEach(btn => btn.addEventListener('click', async () => {
    if (btn.dataset.confirm !== '1') {
      btn.dataset.confirm = '1';
      btn.textContent = t('Сигурен ли си?');
      return;
    }
    try {
      await api.del(`/api/goals/${btn.dataset.delGoal}`);
      render(el);
    } catch (err) { showError(err); }
  }));
}

function goalCard(g) {
  let status;
  if (g.done) status = `<span class="badge">${icon('check', 11)} ${t('Постигната')}</span>`;
  else if (g.overdue) status = `<span class="expense small">${t('Срокът е изтекъл')}</span>`;
  else status = `<span class="small">${t('Отделяй')} <b>${eur(g.perMonth)}</b> ${t('на месец · остават {n} мес.', { n: g.monthsLeft })}</span>`;

  return `<div class="card goal-card">
    <div class="ring-row">
      ${ring(g.progress)}
      <div style="flex:1;min-width:0">
        <h3>${esc(g.name)}</h3>
        <div class="amounts"><b class="num">${eur(g.saved_amount)}</b> <span class="muted">${t('от {s}', { s: eur(g.target_amount) })}</span></div>
        <div class="muted small">${icon('calendar', 13)} ${t('до {d}', { d: fmtDate(g.deadline) })}</div>
      </div>
    </div>
    <div>${status}</div>
    <div class="actions">
      <input id="dep-${g.id}" inputmode="decimal" placeholder="${t('сума')} ${curSymbol()}" aria-label="${t('Сума')}">
      <button class="btn small primary" data-deposit="${g.id}" data-sign="1">${icon('plus', 14)} ${t('Добави')}</button>
      <button class="btn small" data-deposit="${g.id}" data-sign="-1">${t('Изтегли')}</button>
      <button class="btn small ghost danger" data-del-goal="${g.id}" style="margin-left:auto">${icon('trash', 14)}</button>
    </div>
  </div>`;
}
