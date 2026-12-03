/**
 * actions.js – общите действия, които се отварят като „лист отдолу“:
 *  - Добави запис (бутонът + в средата на долната лента)
 *  - Редактирай запис (докосване на запис в списъка)
 *  - Меню „Още“
 *  - Конвертор лева ⇄ евро
 *
 * След всяка промяна изпращаме събитие 'data-changed', а app.js
 * прерисува текущия екран с новите данни.
 */

import { openSheet } from './sheet.js';
import { icon } from './icons.js';
import { mountTxForm } from './views/txForm.js';
import { BGN_RATE, currentCurrency } from './ui.js';
import { t } from './i18n.js';

const changed = () => window.dispatchEvent(new Event('data-changed'));

export function openAddSheet(initial = {}) {
  const s = openSheet({
    title: initial.type === 'income' ? t('Нов приход') : t('Нов запис'),
    body: `<div class="quick-row" style="margin-bottom:14px">
        <a class="btn" href="#/scan" data-close>${icon('camera', 18)} ${t('Сканирай бележка')}</a>
        <button class="btn" type="button" data-say>${icon('mic', 18)} ${t('Кажи го')}</button>
      </div>
      <div data-form></div>`,
  });
  s.el.querySelector('[data-say]').addEventListener('click', () => s.el.querySelector('.mic')?.click());
  mountTxForm(s.el.querySelector('[data-form]'), { initial, onSaved: () => { s.close(); changed(); } });
}

export function openEditSheet(tx) {
  const s = openSheet({ title: t('Редакция') });
  mountTxForm(s.el.querySelector('.sheet-body'), {
    initial: tx,
    submitLabel: t('Запази промените'),
    onSaved: () => { s.close(); changed(); },
    onDeleted: () => { s.close(); changed(); },
  });
}

/** Менюто „Още“ на телефона: всички екрани, които не са в долната лента. */
export function openMoreSheet({ onLogout, onTheme }) {
  const items = [
    ['forecast', 'trend', t('Прогноза'), 'blue'],
    ['scan', 'camera', t('Сканирай'), 'green'],
    ['simulator', 'sliders', t('Симулатор'), 'violet'],
    ['goals', 'target', t('Цели'), 'amber'],
    ['investments', 'coins', t('Инвестиции'), 'green'],
    ['recurring', 'repeat', t('Абонаменти'), 'blue'],
    ['report', 'file', t('Месечен отчет'), 'violet'],
    ['achievements', 'trophy', t('Постижения'), 'amber'],
    ['import', 'upload', t('Внос от Excel'), 'green'],
    ['settings', 'settings', t('Настройки'), 'blue'],
  ];
  const dark = document.documentElement.dataset.theme === 'dark';
  const s = openSheet({
    title: t('Още'),
    body: `<div class="menu-grid">
        ${items.map(([v, ic, label, color]) => `<a class="menu-item" href="#/${v}" data-close><span class="tile ${color}">${icon(ic, 20)}</span>${label}</a>`).join('')}
        ${currentCurrency() === 'EUR' ? `<button class="menu-item" type="button" data-converter><span class="tile green">${icon('exchange', 20)}</span>${t('Лева ⇄ евро')}</button>` : ''}
        <button class="menu-item" type="button" data-theme><span class="tile blue">${icon(dark ? 'sun' : 'moon', 20)}</span>${dark ? t('Светла тема') : t('Тъмна тема')}</button>
      </div>
      <button class="btn danger ghost block" type="button" data-logout style="margin-top:14px">${icon('logout', 18)} ${t('Изход')}</button>`,
  });
  s.el.querySelector('[data-converter]')?.addEventListener('click', () => { s.close(); openConverter(); });
  s.el.querySelector('[data-theme]').addEventListener('click', () => { s.close(); onTheme(); });
  s.el.querySelector('[data-logout]').addEventListener('click', () => { s.close(); onLogout(); });
}

/** Конвертор лева ⇄ евро по фиксирания курс 1 € = 1,95583 лв. */
export function openConverter() {
  const s = openSheet({
    title: t('Лева ⇄ евро'),
    body: `<p class="muted small" style="margin-bottom:14px">${t('Фиксиран курс: 1 € = 1,95583 лв. Полезно, когато цената е написана в лева.')}</p>
      <div class="form">
        <label>${t('Лева')}<input name="bgn" inputmode="decimal" placeholder="0,00"></label>
        <div style="display:grid;place-items:center;color:var(--muted)">${icon('exchange', 22)}</div>
        <label>${t('Евро')}<input name="eur" inputmode="decimal" placeholder="0,00"></label>
        <button class="btn primary block" type="button" data-add>${icon('plus', 18)} ${t('Добави като разход')}</button>
      </div>`,
  });
  const bgnIn = s.el.querySelector('[name=bgn]');
  const eurIn = s.el.querySelector('[name=eur]');
  const num = v => Number(String(v).replace(/\s/g, '').replace(',', '.')) || 0;
  const fmt = v => (Math.round(v * 100) / 100).toFixed(2).replace('.', ',');
  bgnIn.addEventListener('input', () => { eurIn.value = bgnIn.value ? fmt(num(bgnIn.value) / BGN_RATE) : ''; });
  eurIn.addEventListener('input', () => { bgnIn.value = eurIn.value ? fmt(num(eurIn.value) * BGN_RATE) : ''; });
  s.el.querySelector('[data-add]').addEventListener('click', () => {
    const amount = num(eurIn.value);
    s.close();
    openAddSheet(amount ? { amount: String(Math.round(amount * 100) / 100) } : {});
  });
  setTimeout(() => bgnIn.focus(), 50);
}
