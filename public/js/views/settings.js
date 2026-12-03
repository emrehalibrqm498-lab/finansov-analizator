/**
 * views/settings.js – Настройки: език, тема, табло, смяна на парола, данни.
 *
 * Смяната на паролата минава през POST /api/password: сървърът проверява
 * старата парола, хешира новата със scrypt и нова сол и изхвърля всички
 * други устройства, на които си влязъл (текущото остава).
 */

import { api } from '../api.js';
import { icon } from '../icons.js';
import { esc, toast, showError, currentCurrency } from '../ui.js';
import { openSheet } from '../sheet.js';
import { t, lang, setLang, LANGUAGES } from '../i18n.js';
import { getPrefs, toggleIn, updatePrefs } from '../prefs.js';
import { SECTIONS } from './dashboard.js';

/** Валутите, които може да се изберат (без лев – от 2026 г. в България е евро). */
const CURRENCY_NAMES = [['EUR'], ['USD'], ['GBP'], ['CHF'], ['PLN'], ['CZK'], ['RON'], ['HUF'], ['TRY'], ['SEK'], ['NOK'], ['DKK'], ['JPY'], ['CAD'], ['AUD']];
function curName(code) {
  try { return new Intl.DisplayNames([document.documentElement.lang || 'bg'], { type: 'currency' }).of(code); } catch { return code; }
}

/**
 * Смяна на валутата. Пита дали да превърне всички суми по курса на ЕЦБ
 * (напр. 100 € → 116 $) или само да смени знака (ако сумите вече са в новата валута).
 */
async function changeCurrency(next, select) {
  const from = currentCurrency();
  let info;
  try { info = await api.get('/api/currency'); } catch (err) { showError(err); select.value = from; return; }
  const rate = (info.rates[next] || 1) / (info.rates[from] || 1);
  const fmt = new Intl.NumberFormat(document.documentElement.lang || 'bg', { maximumFractionDigits: 4 });
  let done = false;
  const s = openSheet({
    title: t('Смяна на валутата'),
    body: `<div class="form">
      <p>${t('От {a} на {b}', { a: `<b>${from}</b>`, b: `<b>${next}</b>` })}</p>
      <div class="hint" style="text-align:left">1 ${from} = <b>${fmt.format(rate)} ${next}</b><br><span class="small muted">${info.live ? t('Курс на Европейската централна банка от {d}', { d: info.date }) : t('Приблизителен курс (няма връзка с ЕЦБ)')}</span></div>
      <button class="btn primary block" type="button" data-convert>${t('Превърни всички суми')}</button>
      <button class="btn block" type="button" data-relabel>${t('Само смени знака на валутата')}</button>
      <p class="small muted">${t('„Превърни“ преизчислява записите, лимитите, целите и инвестициите. „Само знака“ е за случай, когато сумите вече са в новата валута.')}</p>
    </div>`,
    onClose: () => { if (!done) select.value = from; },
  });
  const apply = async convert => {
    try {
      await api.put('/api/currency', { currency: next, convert });
      done = true;
      location.reload();
    } catch (err) { showError(err); }
  };
  s.el.querySelector('[data-convert]').onclick = () => apply(true);
  s.el.querySelector('[data-relabel]').onclick = () => apply(false);
}

/** Оценка на силата на паролата (0–4) по дължина и видове знаци. */
export function passwordStrength(pw) {
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[a-zа-я]/.test(pw) && /[A-ZА-Я]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^\p{L}\d]/u.test(pw)) score++;
  return Math.min(4, score);
}

export async function render(el) {
  const me = await api.get('/api/me');
  const prefs = getPrefs();
  const dark = document.documentElement.dataset.theme === 'dark';

  el.innerHTML = `
    <div class="page-head"><div><div class="eyebrow">${icon('settings', 14)} ${t('Профил')}</div><h1>${t('Настройки')}</h1></div></div>

    <div class="settings">
      <div class="card">
        <div class="set-row">
          <div class="avatar" style="width:46px;height:46px;font-size:1.2rem">${esc(me.username[0])}</div>
          <div class="grow"><b>${esc(me.username)}</b><span class="muted small">${t('Личен профил')}</span></div>
          <button class="btn small danger ghost" data-logout>${icon('logout', 16)} ${t('Изход')}</button>
        </div>
      </div>

      <div class="card">
        <div class="set-row">
          <span class="tile blue">${icon('globe', 18)}</span>
          <div class="grow"><b>${t('Език')}</b></div>
          <select id="lang-sel" class="compact-select" aria-label="${t('Език')}">
            ${LANGUAGES.map(l => `<option value="${l.id}" ${l.id === lang ? 'selected' : ''}>${l.label}</option>`).join('')}
          </select>
        </div>
        <div class="set-row">
          <span class="tile green">${icon('coins', 18)}</span>
          <div class="grow"><b>${t('Валута')}</b><span class="muted small">${t('Всички суми в приложението')}</span></div>
          <select id="cur-sel" class="compact-select" aria-label="${t('Валута')}">
            ${CURRENCY_NAMES.map(([c]) => `<option value="${c}" ${c === currentCurrency() ? 'selected' : ''}>${c} · ${curName(c)}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><div class="card-title"><span class="tile violet">${icon('dashboard', 18)}</span><div><h2>${t('Изглед')}</h2><div class="muted small">${t('Скрий това, което не ти трябва')}</div></div></div></div>
        <label class="switch-row"><span class="tile">${icon(dark ? 'moon' : 'sun', 17)}</span><span class="grow">${t('Тъмна тема')}</span>
          <input type="checkbox" class="switch" id="theme-sw" ${dark ? 'checked' : ''}></label>
        <label class="switch-row desktop-only"><span class="tile">${icon('panel', 17)}</span><span class="grow">${t('Свито странично меню')}</span>
          <input type="checkbox" class="switch" id="mini-sw" ${prefs.sidebarMini ? 'checked' : ''}></label>
        <div class="muted small" style="margin:14px 4px 6px;font-weight:650">${t('Секции на таблото')}</div>
        <div class="switch-list">
          ${Object.entries(SECTIONS).map(([id, [ic, title]]) => `
            <label class="switch-row"><span class="tile">${icon(ic, 17)}</span><span class="grow">${t(title)}</span>
              <input type="checkbox" class="switch" data-sec="${id}" ${prefs.hidden.includes(id) ? '' : 'checked'}></label>`).join('')}
        </div>
        <button class="btn ghost block" type="button" id="reset-dash" style="margin-top:8px">${t('Покажи всички секции')}</button>
      </div>

      <div class="card">
        <div class="card-head"><div class="card-title"><span class="tile amber">${icon('key', 18)}</span><div><h2>${t('Смяна на парола')}</h2><div class="muted small">${t('Другите устройства ще бъдат изписани')}</div></div></div></div>
        <form id="pw-form" class="form" autocomplete="on">
          <input type="text" name="username" value="${esc(me.username)}" autocomplete="username" hidden>
          <label>${t('Текуща парола')}<input name="current" type="password" autocomplete="current-password" required></label>
          <label>${t('Нова парола')}<input name="next" type="password" autocomplete="new-password" minlength="6" required placeholder="${t('поне 6 знака')}"></label>
          <div class="pw-meter" aria-hidden="true"><i></i></div>
          <span class="muted small" id="pw-hint">&nbsp;</span>
          <label>${t('Повтори новата парола')}<input name="repeat" type="password" autocomplete="new-password" required></label>
          <label class="switch-row" style="padding:4px 0"><span class="grow small">${t('Покажи паролите')}</span><input type="checkbox" class="switch" id="pw-show"></label>
          <p class="error" id="pw-error" hidden></p>
          <button class="btn primary block" type="submit">${icon('lock', 17)} ${t('Смени паролата')}</button>
        </form>
      </div>

      <div class="card">
        <div class="card-head"><div class="card-title"><span class="tile green">${icon('table', 18)}</span><h2>${t('Данни')}</h2></div></div>
        <div class="menu-grid">
          <a class="menu-item" href="#/assistant"><span class="tile violet">${icon('bot', 20)}</span>${t('AI асистент')}</a>
          <a class="menu-item" href="/api/export.xlsx" download><span class="tile green">${icon('table', 20)}</span>${t('Изтегли Excel (.xlsx)')}</a>
          <a class="menu-item" href="#/import"><span class="tile green">${icon('upload', 20)}</span>${t('Внос от Excel')}</a>
          <a class="menu-item" href="/api/export.csv" download><span class="tile violet">${icon('download', 20)}</span>${t('Експорт за Excel')}</a>
        </div>
      </div>
    </div>`;

  // Език – презарежда интерфейса на новия език.
  el.querySelector('#lang-sel').addEventListener('change', e => setLang(e.target.value));
  el.querySelector('#cur-sel').addEventListener('change', e => changeCurrency(e.target.value, e.target));

  el.querySelector('#theme-sw').addEventListener('change', () => document.querySelector('[data-theme]')?.click());
  el.querySelector('#mini-sw').addEventListener('change', e => {
    updatePrefs({ sidebarMini: e.target.checked });
    document.getElementById('app').classList.toggle('mini', e.target.checked);
  });
  el.querySelectorAll('[data-sec]').forEach(cb => cb.addEventListener('change', () => toggleIn('hidden', cb.dataset.sec, !cb.checked)));
  el.querySelector('#reset-dash').addEventListener('click', () => {
    updatePrefs({ hidden: [], collapsed: [] });
    el.querySelectorAll('[data-sec]').forEach(cb => { cb.checked = true; });
    toast(t('Всички секции са видими'));
  });
  el.querySelector('[data-logout]').addEventListener('click', () => window.dispatchEvent(new Event('logout')));

  // ---------- Парола ----------
  const form = el.querySelector('#pw-form');
  const meter = el.querySelector('.pw-meter i');
  const hint = el.querySelector('#pw-hint');
  const errorEl = el.querySelector('#pw-error');
  const LABELS = [t('Много слаба'), t('Слаба'), t('Средна'), t('Добра'), t('Силна')];
  const COLORS = ['var(--expense)', 'var(--expense)', 'var(--warning)', 'var(--info)', 'var(--income)'];
  form.next.addEventListener('input', () => {
    const v = form.next.value;
    const s = passwordStrength(v);
    meter.style.width = v ? `${(s + 1) * 20}%` : '0';
    meter.style.background = COLORS[s];
    hint.textContent = v ? `${t('Сила')}: ${LABELS[s]}` : ' ';
  });
  el.querySelector('#pw-show').addEventListener('change', e => {
    form.querySelectorAll('input[type=password], input[data-pw]').forEach(i => { i.dataset.pw = '1'; i.type = e.target.checked ? 'text' : 'password'; });
  });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    errorEl.hidden = true;
    if (form.next.value !== form.repeat.value) {
      errorEl.textContent = t('Новите пароли не съвпадат');
      errorEl.hidden = false;
      return;
    }
    try {
      await api.post('/api/password', { current: form.current.value, next: form.next.value });
      form.reset();
      meter.style.width = '0';
      hint.textContent = ' ';
      toast(t('Паролата е сменена'));
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.hidden = false;
    }
  });
}
