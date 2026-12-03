/**
 * views/txForm.js – формата за приход/разход, направена за телефон.
 * Използва се в листа „Добави“, при редакция и при сканиране на бележка.
 *
 * Удобства:
 *  - голямо поле за сумата с цифрова клавиатура (inputmode="decimal");
 *  - категориите са плочки с иконки – избират се с едно докосване;
 *  - дата с бутони „Днес“ / „Вчера“ / „Друга“;
 *  - микрофон: казваш „кафе 3,50 вчера“ и формата се попълва сама;
 *  - докато пишеш описанието, сървърът предлага категория (/api/categorize).
 *    Ако сам избереш категория, повече не я пипаме.
 */

import { api, getCategories, categoryById } from '../api.js';
import { icon } from '../icons.js';
import { esc, curSymbol, todayStr, categoryGrid, toast, showError, haptic } from '../ui.js';
import { voiceSupported, listenOnce } from '../voice.js';
import { t } from '../i18n.js';

const yesterdayStr = () => {
  const d = new Date(); d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * @param {HTMLElement} container
 * @param {object} opts  initial, onSaved, onDeleted, submitLabel
 */
export async function mountTxForm(container, opts = {}) {
  const categories = await getCategories();
  const init = { type: 'expense', amount: '', description: '', date: todayStr(), ...opts.initial };
  let type = init.type;
  let category = init.category || null;
  let userPicked = !!init.category;
  let date = init.date;
  let timer = null;

  container.innerHTML = `
    <form class="form" novalidate>
      <div class="seg" role="tablist">
        <button type="button" class="expense" data-type="expense">${icon('up', 16)} ${t('Разход')}</button>
        <button type="button" class="income" data-type="income">${icon('down', 16)} ${t('Приход')}</button>
      </div>
      <div class="amount-field">
        <input name="amount" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${esc(String(init.amount).replace('.', ','))}" aria-label="${t('Сума')}">
        <span>${curSymbol()}</span>
      </div>
      <div class="input-with-btn">
        <input name="description" maxlength="200" placeholder="${t('Описание: Лидл, OMV, кино…')}" value="${esc(init.description)}" autocomplete="off" aria-label="${t('Описание')}">
        <button type="button" class="icon-btn mic" title="${t('Кажи го')}" aria-label="${t('Гласово въвеждане')}">${icon('mic', 20)}</button>
      </div>
      <div class="suggestion" hidden></div>
      <div class="cat-grid" role="group" aria-label="${t('Категория')}"></div>
      <div class="chips" style="margin:0;padding:0" role="group" aria-label="${t('Дата')}">
        <button type="button" class="chip" data-date="today">${t('Днес')}</button>
        <button type="button" class="chip" data-date="yesterday">${t('Вчера')}</button>
        <label class="chip" style="position:relative;overflow:hidden">${icon('calendar', 15)} <span class="date-label">${t('Друга дата')}</span>
          <input type="date" name="date" max="${todayStr()}" value="${esc(date)}" style="position:absolute;inset:0;opacity:0;min-height:0" aria-label="${t('Дата')}"></label>
      </div>
      <button class="btn primary block" type="submit">${icon('check', 18)} ${esc(opts.submitLabel || t('Запиши'))}</button>
      ${opts.onDeleted ? `<button class="btn danger ghost" type="button" data-delete>${icon('trash', 16)} ${t('Изтрий записа')}</button>` : ''}
    </form>`;

  const form = container.querySelector('form');
  const grid = form.querySelector('.cat-grid');
  const sugEl = form.querySelector('.suggestion');
  const amountInput = form.amount;
  const micBtn = form.querySelector('.mic');

  function renderGrid(suggested) {
    grid.innerHTML = categoryGrid(categories, type, category);
    if (suggested) grid.querySelector(`[data-cat="${suggested}"]`)?.classList.add('suggested');
  }

  function setType(tx) {
    type = tx;
    form.querySelectorAll('[data-type]').forEach(b => b.classList.toggle('active', b.dataset.type === tx));
    if (categoryById(category).type !== tx) { category = null; userPicked = false; }
    renderGrid();
    if (!userPicked) suggest();
  }

  function setDate(d) {
    date = d;
    form.date.value = d;
    const isToday = d === todayStr(), isYesterday = d === yesterdayStr();
    form.querySelector('[data-date=today]').classList.toggle('active', isToday);
    form.querySelector('[data-date=yesterday]').classList.toggle('active', isYesterday);
    const other = form.querySelector('.date-label');
    other.textContent = isToday || isYesterday ? t('Друга дата') : d.split('-').reverse().join('.');
    other.parentElement.classList.toggle('active', !isToday && !isYesterday);
  }

  /** Пита сървъра за категория по описанието. */
  async function suggest() {
    const text = form.description.value.trim();
    if (text.length < 2) { sugEl.hidden = true; return; }
    try {
      const s = await api.get(`/api/categorize?type=${type}&text=${encodeURIComponent(text)}`);
      if (!s.confidence) { sugEl.hidden = true; return; }
      const c = categoryById(s.category);
      sugEl.innerHTML = `${icon('sparkles', 16)} <span>${t('Предложение:')} <b>${esc(c.label)}</b></span>
        <span class="confidence" title="${t('Увереност')}"><i style="width:${Math.round(s.confidence * 100)}%"></i></span>
        <span class="muted small">${Math.round(s.confidence * 100)}%</span>`;
      sugEl.hidden = false;
      if (!userPicked) { category = s.category; renderGrid(s.category); }
    } catch { /* предложението не е задължително */ }
  }

  form.querySelectorAll('[data-type]').forEach(b => b.addEventListener('click', () => setType(b.dataset.type)));
  form.querySelector('[data-date=today]').addEventListener('click', () => setDate(todayStr()));
  form.querySelector('[data-date=yesterday]').addEventListener('click', () => setDate(yesterdayStr()));
  form.date.addEventListener('change', () => form.date.value && setDate(form.date.value));
  grid.addEventListener('click', e => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    category = b.dataset.cat;
    userPicked = true;
    haptic(8);
    renderGrid();
  });
  form.description.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(suggest, 300); // изчакваме потребителят да спре да пише
  });

  // Гласово въвеждане: текстът минава през същия анализатор като Ctrl+K.
  micBtn.addEventListener('click', async () => {
    if (!voiceSupported) return toast(t('Гласовото въвеждане не се поддържа тук. Пробвай с Chrome.'), 'error');
    try {
      const text = await listenOnce(state => micBtn.classList.toggle('listening', state === 'listening'));
      const p = await api.post('/api/quick-parse', { text });
      if (p.amount) amountInput.value = String(p.amount).replace('.', ',');
      form.description.value = p.description;
      setDate(p.date);
      if (p.type !== type) setType(p.type);
      userPicked = false;
      category = p.category;
      renderGrid(p.category);
      suggest();
      toast(`${t('Чух:')} „${text}“`);
    } catch (err) { showError(err); }
  });

  form.querySelector('[data-delete]')?.addEventListener('click', async e => {
    const b = e.currentTarget;
    if (b.dataset.confirm !== '1') {
      b.dataset.confirm = '1';
      b.innerHTML = `${icon('trash', 16)} ${t('Натисни пак, за да изтриеш')}`;
      return;
    }
    try {
      await api.del(`/api/transactions/${init.id}`);
      haptic(20);
      toast(t('Записът е изтрит'));
      opts.onDeleted?.();
    } catch (err) { showError(err); }
  });

  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (!category) return toast(t('Избери категория'), 'error');
    const body = {
      type, category, date,
      amount: amountInput.value.replace(/\s/g, '').replace(',', '.'),
      description: form.description.value,
      source: init.source,
    };
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const saved = init.id ? await api.put(`/api/transactions/${init.id}`, body) : await api.post('/api/transactions', body);
      haptic(15);
      toast(init.id ? t('Записът е обновен') : t('Записът е добавен'));
      opts.onSaved?.(saved);
    } catch (err) {
      showError(err);
    } finally {
      btn.disabled = false;
    }
  });

  setType(type);
  setDate(date);
  if (init.description && !init.category) suggest();
  if (!init.id && !init.amount && matchMedia('(pointer: fine)').matches) amountInput.focus();
  return form;
}
