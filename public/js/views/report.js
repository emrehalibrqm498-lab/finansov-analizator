/**
 * views/report.js – месечен отчет: месецът, разказан с няколко ярки карти.
 * Подходящ за споделяне или показване пред комисията.
 */

import { api } from '../api.js';
import { icon } from '../icons.js';
import { eur, esc, monthLabel, addMonths, currentMonthStr, catTile, fmtDate, emptyState } from '../ui.js';
import { t } from '../i18n.js';

let month = addMonths(currentMonthStr(), -1);

export async function render(el) {
  const r = await api.get(`/api/report?month=${month}`);

  const head = `
    <div class="page-head">
      <div><div class="eyebrow">${icon('file', 14)} ${t('Отчет')}</div><h1>${esc(r.monthLabel[0].toUpperCase() + r.monthLabel.slice(1))}</h1></div>
      <div class="month-nav">
        <button class="icon-btn" data-m="-1" aria-label="${t('Предишен месец')}">${icon('left', 18)}</button>
        <b>${esc(monthLabel(month))}</b>
        <button class="icon-btn" data-m="1" aria-label="${t('Следващ месец')}" ${month >= currentMonthStr() ? 'disabled style="opacity:.3"' : ''}>${icon('right', 18)}</button>
      </div>
    </div>`;

  if (!r.transactions) {
    el.innerHTML = `${head}<div class="card">${emptyState('file', t('Няма записи за този месец.'))}</div>`;
    bindNav(el);
    return;
  }

  const maxWd = Math.max(...r.weekday.map(w => w.total), 1);
  const changeText = r.expensesChangePct === null ? ''
    : r.expensesChangePct > 0 ? t('с {p}% повече от предишния месец', { p: r.expensesChangePct }) : r.expensesChangePct < 0 ? t('с {p}% по-малко от предишния месец', { p: Math.abs(r.expensesChangePct) }) : t('колкото предишния месец');

  el.innerHTML = `${head}
    <div class="story-grid grid">
      <div class="story s1">
        <div class="k">${r.isCurrent ? t('Спести досега') : t('Спести')}</div>
        <div class="v num">${eur(r.saved)}</div>
        <p>${r.savingsRate !== null ? `${t('{p}% от приходите.', { p: r.savingsRate })} ${r.savingsRate >= 20 ? t('Над препоръчителните 20%.') : t('Целта е поне 20%.')}` : ''}</p>
      </div>
      <div class="story s2">
        <div class="k">${t('Похарчи')}</div>
        <div class="v num">${eur(r.expenses)}</div>
        <p>${changeText}${changeText ? '. ' : ''}${t('Средно')} ${eur(r.perDay)} ${t('на ден.')}</p>
      </div>
      ${r.favourite ? `<div class="story s3">
        <div class="k">${t('Любимото място')}</div>
        <div class="v">${esc(r.favourite.description)}</div>
        <p>${t('{n} посещения · общо {s}', { n: r.favourite.count, s: eur(r.favourite.total) })}</p>
      </div>` : ''}
      ${r.biggest ? `<div class="story s4">
        <div class="k">${t('Най-голям разход')}</div>
        <div class="v num">${eur(r.biggest.amount)}</div>
        <p>${esc(r.biggest.description || r.biggest.label)} · ${fmtDate(r.biggest.date)}</p>
      </div>` : ''}
    </div>

    <div class="grid two">
      <div class="card">
        <div class="card-head"><h2>${t('Къде отидоха парите')}</h2><span class="muted small">${t('{n} записа', { n: r.transactions })}</span></div>
        <div class="bars">${r.topCategories.map(c => `
          <div class="bar-row">
            <span style="display:flex;align-items:center;gap:10px">${catTile(c.category, 30)} <b style="font-weight:600">${esc(c.label)}</b></span>
            <span class="num"><b>${eur(c.total)}</b> <span class="muted">· ${c.share}%</span></span>
            <div class="track"><i style="width:${c.share}%;background:${c.color}"></i></div>
          </div>`).join('')}
        </div>
      </div>
      <div class="card">
        <div class="card-head"><h2>${t('Дни от седмицата')}</h2>${r.busiestDay ? `<span class="muted small">${t('най-скъп:')} ${esc(r.busiestDay)}</span>` : ''}</div>
        <div class="weekday">${r.weekday.map(w => `
          <div class="${w.day === r.busiestDay ? 'max' : ''}" title="${esc(w.day)}: ${eur(w.total)}">
            <i style="height:${Math.max(4, w.total / maxWd * 110)}px"></i>${esc(w.day)}
          </div>`).join('')}
        </div>
        <p class="muted small" style="margin-top:12px">${t('Без наема и абонаментите – само ежедневните разходи.')}</p>
      </div>
    </div>`;
  bindNav(el);
}

function bindNav(el) {
  el.querySelectorAll('[data-m]').forEach(b => b.addEventListener('click', () => {
    const next = addMonths(month, Number(b.dataset.m));
    if (next > currentMonthStr()) return;
    month = next;
    render(el);
  }));
}
