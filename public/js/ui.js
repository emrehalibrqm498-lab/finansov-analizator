/**
 * ui.js – общи помощни функции за интерфейса.
 */

import { categoryById } from './api.js';
import { icon } from './icons.js';
import { t, lang, langInfo } from './i18n.js';

// Сумите се форматират според езика и валутата на потребителя:
// 1 234,50 € (bg/de), €1,234.50 (en), 1 234,50 щ.д. (USD на български)…
let currency = 'EUR';
let moneyFormat = new Intl.NumberFormat(langInfo().locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' });

/** Задава валутата (идва от профила при вход). */
export function setCurrency(code) {
  currency = code || 'EUR';
  moneyFormat = new Intl.NumberFormat(langInfo().locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' });
}
export const currentCurrency = () => currency;

/** Символът на валутата: €, $, £, CHF… */
export function curSymbol() {
  return moneyFormat.formatToParts(1).find(p => p.type === 'currency')?.value || currency;
}

/** 1234.5 → "1234,50 €" (името е историческо – форматира във валутата на потребителя) */
export const eur = x => moneyFormat.format(x || 0);

/** '2026-11-08' → '08.11.2026' */
export const fmtDate = d => d.split('-').reverse().join('.');

/** Днешна дата 'YYYY-MM-DD' */
export function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export const currentMonthStr = () => todayStr().slice(0, 7);

export function addMonths(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const n = y * 12 + (m - 1) + delta;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
}

const MONTH_NAMES = {
  bg: [['януари', 'февруари', 'март', 'април', 'май', 'юни', 'юли', 'август', 'септември', 'октомври', 'ноември', 'декември'],
    ['яну', 'фев', 'мар', 'апр', 'май', 'юни', 'юли', 'авг', 'сеп', 'окт', 'ное', 'дек']],
  en: [['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']],
  de: [['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
    ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez']],
};
export const MONTHS = MONTH_NAMES[lang][0];
const MONTHS_SHORT = MONTH_NAMES[lang][1];
export const monthLabel = m => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;
export const monthShort = m => `${MONTHS_SHORT[Number(m.slice(5)) - 1]} ’${m.slice(2, 4)}`;
export const monthShortOnly = m => MONTHS_SHORT[Number(m.slice(5)) - 1];

/** Относителна дата: днес, вчера, или 08.11.2026 */
export function relDate(d) {
  const td = todayStr();
  const y = new Date(); y.setDate(y.getDate() - 1);
  const ys = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`;
  return d === td ? t('Днес') : d === ys ? t('Вчера') : fmtDate(d);
}

/**
 * Защита от XSS: всеки текст, въведен от потребителя, минава оттук,
 * преди да се сложи в HTML.
 */
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Цветна плочка с SVG иконката на категорията (без емоджи). */
export function catTile(id, size = 38) {
  const c = categoryById(id);
  return `<span class="tile" style="width:${size}px;height:${size}px;background:${c.color}22;color:${c.color}">${icon(c.icon, Math.round(size * 0.5))}</span>`;
}

/** Решетка с плочки за избор на категория (удобна за пръст). */
export function categoryGrid(categories, type, selected) {
  return categories.filter(c => c.type === type).map(c => `
    <button type="button" class="cat-opt ${c.id === selected ? 'active' : ''}" data-cat="${c.id}" aria-pressed="${c.id === selected}">
      ${catTile(c.id, 36)}<span>${esc(c.label)}</span>
    </button>`).join('');
}

/** Курс лев–евро (фиксиран при приемането на еврото). */
export const BGN_RATE = 1.95583;
const bgnFormat = new Intl.NumberFormat(langInfo().locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const bgn = x => `${bgnFormat.format((x || 0) * BGN_RATE)} ${t('лв.')}`;

/** Кратка вибрация на телефона при успешно действие (ако устройството поддържа). */
export function haptic(ms = 12) {
  try { navigator.vibrate?.(ms); } catch { /* няма значение */ }
}

/** Етикет с цвят и иконка за категория. */
export function catChip(id) {
  const c = categoryById(id);
  return `<span class="cat-chip"><span class="dot" style="background:${c.color}"></span>${esc(c.label)}</span>`;
}

/** Кратко известие в ъгъла на екрана. */
export function toast(message, type = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${type === 'error' ? 'error' : ''}`;
  el.innerHTML = `${icon(type === 'error' ? 'alert' : 'check', 18)}<span></span>`;
  el.querySelector('span').textContent = message;
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), 3500);
}

/** Показва грешка от сървъра. */
export const showError = err => toast(err.message || t('Грешка'), 'error');

/** Лента за прогрес: зелена/жълта/червена според процента. */
export function progressBar(pct, big = false) {
  const cls = pct > 100 ? 'over' : pct >= 80 ? 'warn' : '';
  return `<div class="progress ${cls} ${big ? 'big' : ''}"><i style="width:${Math.min(100, Math.max(0, pct))}%"></i></div>`;
}

/** Кръгов индикатор (за цели). */
export function ring(pct, size = 74, stroke = 8, color = 'url(#ringGrad)') {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return `<div class="ring" style="width:${size}px;height:${size}px">
    <svg width="${size}" height="${size}">
      <defs><linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#10b981"/><stop offset="1" stop-color="#6366f1"/></linearGradient></defs>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--surface-3)" stroke-width="${stroke}"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round"
        stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - Math.min(100, pct) / 100)}"/>
    </svg><span>${Math.round(pct)}%</span></div>`;
}

/** Връща <option> елементи за категориите от даден тип. */
export function categoryOptions(categories, type, selected) {
  return categories.filter(c => c.type === type)
    .map(c => `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${esc(c.label)}</option>`).join('');
}

/** Съвет (insight) като HTML. */
const INSIGHT_ICONS = { danger: 'alert', warning: 'zap', info: 'info', success: 'check' };
export function insightHtml(i) {
  return `<div class="insight ${i.level}"><span class="tile">${icon(i.icon || INSIGHT_ICONS[i.level] || 'info', 17)}</span>
    <div><b>${esc(i.title)}</b><p>${esc(i.text)}</p></div></div>`;
}

/** Процентна промяна като цветен "чип". За разходите ръстът е "лош". */
export function deltaChip(pct, goodWhenUp = false) {
  if (pct === null || pct === undefined) return `<span class="chip-delta neutral">${t('няма данни')}</span>`;
  if (pct === 0) return '<span class="chip-delta neutral">0%</span>';
  const up = pct > 0;
  const good = goodWhenUp ? up : !up;
  return `<span class="chip-delta ${good ? 'good' : 'bad'}">${icon(up ? 'up' : 'down', 13)}${Math.abs(pct)}%</span>`;
}

/**
 * Анимирано броене на числата: <span data-count="1234.5" data-format="eur">.
 * Използва requestAnimationFrame и "ease-out" крива.
 */
export function animateCounters(root) {
  root.querySelectorAll('[data-count]').forEach(el => {
    const target = Number(el.dataset.count);
    const fmt = el.dataset.format === 'eur' ? eur : el.dataset.format === 'pct' ? v => `${Math.round(v)}%` : v => Math.round(v);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = fmt(target); return; }
    const start = performance.now();
    const dur = 900;
    const step = now => {
      const k = Math.min(1, (now - start) / dur);
      el.textContent = fmt(target * (1 - Math.pow(1 - k, 3)));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

/** Скелет за зареждане – сиви "трептящи" блокове, докато чакаме сървъра. */
export function skeleton() {
  return `<div class="page-head"><div class="skeleton" style="width:220px;height:40px"></div></div>
    <div class="skeleton" style="height:190px"></div>
    <div class="grid kpis" style="margin-top:12px">${'<div class="skeleton" style="height:96px"></div>'.repeat(4)}</div>
    <div class="skeleton" style="height:260px;margin-top:12px"></div>`;
}

/** Празно състояние с иконка. */
export function emptyState(ic, text) {
  return `<div class="empty"><div class="tile violet">${icon(ic, 22)}</div>${text}</div>`;
}
