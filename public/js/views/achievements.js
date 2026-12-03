/**
 * views/achievements.js – постижения и поредни дни със записи.
 * Малките награди мотивират да се продължи с навика.
 */

import { api } from '../api.js';
import { icon } from '../icons.js';
import { esc, progressBar } from '../ui.js';
import { t } from '../i18n.js';

export async function render(el) {
  const a = await api.get('/api/achievements');

  el.innerHTML = `
    <div class="page-head">
      <div><div class="eyebrow">${icon('trophy', 14)} ${t('Мотивация')}</div><h1>${t('Постижения')}</h1>
        <div class="sub">${t('{a} от {b} отключени', { a: a.unlocked, b: a.total })}</div></div>
    </div>

    <div class="card">
      <div class="streak">
        <div class="flame">${icon('flame', 28)}</div>
        <div style="flex:1">
          <h2 style="font-size:1.4rem">${a.streak} ${a.streak === 1 ? t('ден') : t('дни')} ${t('подред')}</h2>
          <p class="muted small">${a.streak ? t('Записвай поне по един разход на ден, за да не прекъснеш серията.') : t('Добави разход днес, за да започнеш серия.')}</p>
        </div>
      </div>
      <div style="margin-top:14px">${progressBar(a.unlocked / a.total * 100, true)}</div>
    </div>

    <div class="section-title"><h2>${t('Всички награди')}</h2></div>
    <div class="badges">
      ${a.list.map(b => `
        <div class="badge-card ${b.unlocked ? '' : 'locked'}">
          <div class="medal">${icon(b.unlocked ? b.icon : 'lock', 22)}</div>
          <b>${esc(b.title)}</b>
          <p>${esc(b.text)}</p>
          ${b.unlocked ? `<span class="badge">${icon('check', 11)} ${t('отключено')}</span>` : `${progressBar(b.progress * 100)}${b.detail ? `<p>${esc(b.detail)}</p>` : ''}`}
        </div>`).join('')}
    </div>`;
}
