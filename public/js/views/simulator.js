/**
 * views/simulator.js – симулатор „Какво ако?“.
 *
 * Отговаря на въпроси като:
 *   „Ако харча 30% по-малко за заведения и изкарвам 100 € повече на месец,
 *    колко ще спестя за година и кога ще си купя лаптопа?“
 *
 * Изходни данни: прогнозата за следващия месец (/api/forecast) и целите.
 * Сметките са в браузъра, затова резултатът се обновява мигновено
 * при всяко движение на плъзгачите.
 *
 *   Спестяване на месец = прогнозни приходи + допълнителен доход
 *                         − Σ (прогноза за категорията × (1 − намаление%))
 *   Месеци до целта     = първият месец, в който натрупаното ≥ оставащата сума
 *
 * Графиката не е права линия: сървърът връща прогноза месец по месец
 * (f.year) със сезонност – зимните сметки, декемврийските подаръци,
 * месеците с допълнителни хонорари. Затова кривата има реални „чупки“.
 */

import { api } from '../api.js';
import { icon } from '../icons.js';
import { eur, esc, emptyState, MONTHS, catTile } from '../ui.js';
import { savingsProjection } from '../charts.js';
import { t } from '../i18n.js';

export async function render(el) {
  const [f, goals] = await Promise.all([api.get('/api/forecast?year=1'), api.get('/api/goals')]);
  const cats = f.categories.filter(c => c.type === 'expense' && c.variable > 1).sort((a, b) => b.variable - a.variable);

  if (!cats.length) {
    el.innerHTML = `<div class="page-head"><h1>${t('Симулатор „Какво ако?“')}</h1></div><div class="card">${emptyState('sliders', t('Още няма достатъчно данни за симулация.'))}</div>`;
    return;
  }

  const state = { cuts: Object.fromEntries(cats.map(c => [c.category, 0])), extra: 0 };
  const activeGoals = goals.filter(g => !g.done);

  el.innerHTML = `
    <div class="page-head">
      <div><div class="eyebrow">${icon('sliders', 14)} ${t('Планиране')}</div><h1>${t('Симулатор „Какво ако?“')}</h1>
        <div class="sub">${t('Промени навиците си на шега и виж реалния ефект върху спестяванията и целите.')}</div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn small" data-preset="wants">${icon('zap', 15)} ${t('−25% на желанията')}</button>
        <button class="btn small" data-preset="side">${icon('plus', 15)} +${eur(150)} ${t('доход')}</button>
        <button class="btn small ghost" data-preset="reset">${t('Нулирай')}</button>
      </div>
    </div>

    <div class="grid side">
      <div>
        <div class="card">
          <div class="card-head"><h2>${t('Намали разходите')}</h2><span class="muted">${t('прогноза за {m}', { m: esc(f.monthLabel) })}</span></div>
          ${cats.map(c => `
            <div class="sim-row">
              <div class="name">${catTile(c.category, 32)}${esc(c.label)}</div>
              <input type="range" min="0" max="60" step="5" value="0" data-cat="${c.category}" aria-label="${t('Намаление')} ${esc(c.label)}">
              <div class="val"><b class="num" id="v-${c.category}">${eur(c.variable)}</b><span class="muted small" id="p-${c.category}">${t('без промяна')}</span></div>
            </div>`).join('')}
        </div>
        <div class="card" style="margin-top:18px">
          <div class="card-head"><h2>${t('Допълнителен доход')}</h2><span class="muted">${t('напр. почасова работа')}</span></div>
          <div class="sim-row">
            <div class="name"><span class="tile green" style="width:32px;height:32px">${icon('plus', 16)}</span>${t('На месец')}</div>
            <input type="range" min="0" max="600" step="10" value="0" id="extra" aria-label="${t('Допълнителен доход')}">
            <div class="val"><b class="num income" id="extra-v">+${eur(0)}</b></div>
          </div>
        </div>
      </div>

      <div class="card sim-result">
        <div class="muted small" style="font-weight:600">${t('Спестяване на месец')}</div>
        <div class="big-number num" id="r-month"></div>
        <div id="r-diff" class="small" style="margin:4px 0 14px"></div>
        <div class="grid two" style="gap:10px">
          <div style="background:var(--surface-2);border-radius:12px;padding:12px"><div class="muted small">${t('За 1 година')}</div><b class="num" id="r-year" style="font-size:1.15rem"></b></div>
          <div style="background:var(--surface-2);border-radius:12px;padding:12px"><div class="muted small">${t('Норма на спестяване')}</div><b class="num" id="r-rate" style="font-size:1.15rem"></b></div>
        </div>
        <div class="chart-box short" style="margin-top:14px"><canvas id="ch-sim"></canvas></div>
        ${activeGoals.length ? `<h3 style="margin:16px 0 2px">${t('Кога ще постигнеш целите')}</h3><div class="muted small">${t('ако цялото спестяване отива за съответната цел')}</div><div id="r-goals"></div>` : ''}
      </div>
    </div>`;

  const base = f.income - f.expenses;
  const year = f.year || [];

  /** Спестено през всеки от следващите 12 месеца – без промени и с промените. */
  function monthlySeries() {
    const without = year.map(m => m.saved);
    const withCuts = year.map(m => {
      let cut = 0;
      for (const c of cats) cut += (m.variable[c.category] || 0) * state.cuts[c.category] / 100;
      return m.saved + cut + state.extra;
    });
    return { without, withCuts };
  }

  /** След колко месеца натрупаното стига сумата (Infinity, ако не стига до 10 години). */
  function monthsToReach(amount, series) {
    let acc = 0;
    for (let i = 0; i < 120; i++) {
      acc += series[i % series.length];       // след 12-ия месец повтаряме годишния цикъл
      if (acc >= amount) return i + 1;
    }
    return Infinity;
  }

  function etaText(months) {
    if (!isFinite(months) || months <= 0) return t('никога при тези разходи');
    const d = new Date();
    d.setMonth(d.getMonth() + months);
    return `${MONTHS[d.getMonth()]} ${d.getFullYear()} (${months} ${t('мес.')})`;
  }

  function recalc() {
    let saved = 0;
    for (const c of cats) {
      const pct = state.cuts[c.category];
      const after = c.variable * (1 - pct / 100);
      saved += c.variable - after;
      el.querySelector(`#v-${c.category}`).textContent = eur(after);
      el.querySelector(`#p-${c.category}`).innerHTML = pct ? `<span class="income">−${pct}% · +${eur(c.variable - after)}</span>` : t('без промяна');
    }
    const scenario = base + saved + state.extra;
    const income = f.income + state.extra;
    const series = year.length ? monthlySeries() : { without: Array(12).fill(base), withCuts: Array(12).fill(scenario) };
    const yearTotal = series.withCuts.reduce((a, b) => a + b, 0);

    el.querySelector('#r-month').textContent = eur(scenario);
    el.querySelector('#r-month').className = `big-number num ${scenario >= 0 ? 'income' : 'expense'}`;
    const diff = scenario - base;
    el.querySelector('#r-diff').innerHTML = diff > 0.5
      ? `<span class="chip-delta good">${icon('up', 13)} +${eur(diff)}</span> <span class="muted">${t('спрямо сегашните навици ({b})', { b: eur(base) })}</span>`
      : `<span class="muted">${t('Сегашни навици:')} ${eur(base)} ${t('на месец')}</span>`;
    el.querySelector('#r-year').textContent = eur(yearTotal);
    el.querySelector('#r-rate').textContent = income > 0 ? `${Math.round(scenario / income * 100)}%` : '—';
    el.querySelector('#extra-v').textContent = `+${eur(state.extra)}`;

    const goalsEl = el.querySelector('#r-goals');
    if (goalsEl) {
      goalsEl.innerHTML = activeGoals.map(g => {
        const mBase = monthsToReach(g.remaining, series.without);
        const mNew = monthsToReach(g.remaining, series.withCuts);
        const faster = isFinite(mBase) && isFinite(mNew) ? mBase - mNew : 0;
        return `<div class="goal-eta"><div><b>${esc(g.name)}</b><div class="muted small">${t('остават {s}', { s: eur(g.remaining) })}</div></div>
          <div class="right"><div class="num">${etaText(mNew)}</div>${faster > 0 ? `<div class="faster">${t('{n} мес. по-рано', { n: faster })}</div>` : ''}</div></div>`;
      }).join('');
    }
    savingsProjection('ch-sim', series.without, series.withCuts, year.map(m => m.month));
  }

  el.querySelectorAll('input[data-cat]').forEach(r => r.addEventListener('input', () => {
    state.cuts[r.dataset.cat] = Number(r.value);
    recalc();
  }));
  el.querySelector('#extra').addEventListener('input', e => { state.extra = Number(e.target.value); recalc(); });

  el.querySelectorAll('[data-preset]').forEach(b => b.addEventListener('click', () => {
    const preset = b.dataset.preset;
    for (const c of cats) {
      if (preset === 'reset') state.cuts[c.category] = 0;
      if (preset === 'wants' && c.group === 'wants') state.cuts[c.category] = 25;
    }
    if (preset === 'reset') state.extra = 0;
    if (preset === 'side') state.extra = 150;
    el.querySelectorAll('input[data-cat]').forEach(r => { r.value = state.cuts[r.dataset.cat]; });
    el.querySelector('#extra').value = state.extra;
    recalc();
  }));

  recalc();
}
