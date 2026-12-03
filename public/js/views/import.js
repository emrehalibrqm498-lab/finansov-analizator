/**
 * views/import.js – внос на записи от Excel (.xlsx) или CSV в 3 стъпки:
 *
 *  1. Избор на файл (или примерния файл с банково извлечение).
 *  2. Колони: програмата сама познава коя колона е дата, сума, описание
 *     (вкл. отделни колони Дебит/Кредит). Потребителят може да поправи.
 *  3. Преглед: всеки ред с предложена категория (умният категоризатор),
 *     дубликатите и грешните редове са отбелязани и не се внасят.
 *     Категорията може да се смени преди записа.
 *
 * След вноса може да се отмени с един бутон (всички записи от него се изтриват).
 */

import { api, getCategories } from '../api.js';
import { icon } from '../icons.js';
import { eur, esc, fmtDate, toast, showError, catTile, categoryOptions, haptic } from '../ui.js';
import { t } from '../i18n.js';

const FIELDS = [
  ['date', 'Дата', true],
  ['description', 'Описание', false],
  ['amount', 'Сума (+/−)', false],
  ['debit', 'Дебит (разход)', false],
  ['credit', 'Кредит (приход)', false],
  ['type', 'Тип (приход/разход)', false],
  ['category', 'Категория', false],
];

const PROBLEMS = {
  duplicate: 'вече е въведен',
  date: 'няма дата',
  amount: 'няма сума',
  future: 'дата в бъдещето',
};

let state = null;

export async function render(el) {
  state = { step: 1 };
  await drawUpload(el);
}

function steps(n) {
  return `<div class="import-steps" aria-hidden="true">${[1, 2, 3].map(i => `<span class="${i <= n ? 'on' : ''}"></span>`).join('')}</div>`;
}

function head(sub) {
  return `<div class="page-head"><div><div class="eyebrow">${icon('table', 14)} ${t('Данни')}</div><h1>${t('Внос от Excel')}</h1>
    <div class="sub">${sub}</div></div></div>`;
}

/* ---------------- Стъпка 1: файл ---------------- */

async function drawUpload(el) {
  const batches = await api.get('/api/import/batches').catch(() => []);
  el.innerHTML = `${head(t('Качи банково извлечение или своя таблица – записите влизат с автоматични категории.'))}
    ${steps(1)}
    <div class="card">
      <label class="dropzone" id="drop">
        <span class="tile green">${icon('upload', 26)}</span>
        <b>${t('Избери файл')}</b>
        <span class="muted small">${t('.xlsx или .csv · до 5 MB · до 2000 реда')}</span>
        <input type="file" id="file" accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" hidden>
      </label>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
        <button class="btn" type="button" id="sample">${icon('file', 17)} ${t('Пробвай с примерен файл')}</button>
        <a class="btn ghost" href="/samples/primer-bankovo-izvlechenie.xlsx" download>${icon('download', 17)} ${t('Изтегли примера')}</a>
      </div>
    </div>

    <div class="card" style="margin-top:12px">
      <div class="card-head"><div class="card-title"><span class="tile blue">${icon('info', 18)}</span><h2>${t('Как работи')}</h2></div></div>
      <ul class="muted small" style="margin:0;padding-left:18px;display:grid;gap:6px">
        <li>${t('Сами намираме реда със заглавията и колоните за дата, сума и описание – на български, английски и немски.')}</li>
        <li>${t('Поддържаме една колона със знак (+/−) или отделни колони Дебит и Кредит.')}</li>
        <li>${t('Ако сумите са в лева, ги превръщаме в евро по курс 1,95583.')}</li>
        <li>${t('Вече въведените записи се разпознават и не се дублират.')}</li>
      </ul>
    </div>

    ${batches.length ? `<div class="card" style="margin-top:12px">
      <div class="card-head"><h2>${t('Последни вносове')}</h2></div>
      ${batches.map(b => `<div class="set-row">
        <span class="tile green">${icon('table', 17)}</span>
        <div class="grow"><b>${t('{n} записа', { n: b.count })}</b><span class="muted small">${fmtDate(b.from_date)} – ${fmtDate(b.to_date)}</span></div>
        <button class="btn small danger ghost" data-undo="${b.batch}">${t('Отмени')}</button>
      </div>`).join('')}
    </div>` : ''}`;

  const input = el.querySelector('#file');
  const drop = el.querySelector('#drop');
  input.addEventListener('change', () => input.files[0] && loadFile(el, input.files[0]));
  ['dragenter', 'dragover'].forEach(e => drop.addEventListener(e, ev => { ev.preventDefault(); drop.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach(e => drop.addEventListener(e, ev => { ev.preventDefault(); drop.classList.remove('drag'); }));
  drop.addEventListener('drop', ev => ev.dataTransfer.files[0] && loadFile(el, ev.dataTransfer.files[0]));
  el.querySelector('#sample').addEventListener('click', async () => {
    const blob = await fetch('/samples/primer-bankovo-izvlechenie.xlsx').then(r => r.blob());
    loadFile(el, new File([blob], 'primer-bankovo-izvlechenie.xlsx'));
  });
  el.querySelectorAll('[data-undo]').forEach(b => b.addEventListener('click', async () => {
    if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = t('Сигурен ли си?'); return; }
    try {
      const r = await api.del(`/api/import/${b.dataset.undo}`);
      toast(t('Изтрити записи: {n}', { n: r.deleted }));
      drawUpload(el);
    } catch (err) { showError(err); }
  }));
}

/** Чете файла като base64 и го праща на сървъра за разчитане. */
async function loadFile(el, file) {
  if (file.size > 5 * 1024 * 1024) return toast(t('Файлът е по-голям от 5 MB'), 'error');
  const drop = el.querySelector('#drop');
  if (drop) drop.innerHTML = `<span class="tile green">${icon('clock', 26)}</span><b>${t('Чета файла…')}</b><span class="muted small">${esc(file.name)}</span>`;
  try {
    const data = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1] || '');
      r.onerror = reject;
      r.readAsDataURL(file);
    });
    const table = await api.post('/api/import/parse', { filename: file.name, data });
    state = { step: 2, file: file.name, table, mapping: { ...table.mapping }, bgn: table.bgn, positiveIsIncome: true };
    drawMapping(el);
  } catch (err) {
    showError(err);
    drawUpload(el);
  }
}

/* ---------------- Стъпка 2: колони ---------------- */

function drawMapping(el) {
  const { table, mapping } = state;
  const colOptions = sel => `<option value="-1">${t('— няма —')}</option>` +
    table.columns.map((c, i) => `<option value="${i}" ${i === sel ? 'selected' : ''}>${esc(c)}</option>`).join('');
  const usesSplit = mapping.debit >= 0 || mapping.credit >= 0;

  el.innerHTML = `${head(`${esc(state.file)} · ${t('{n} реда', { n: table.totalRows })}`)}
    ${steps(2)}
    <div class="card">
      <div class="card-head"><div class="card-title"><span class="tile violet">${icon('sparkles', 18)}</span><div><h2>${t('Колони')}</h2><div class="muted small">${t('Познахме ги автоматично – провери ги')}</div></div></div></div>
      <div class="map-grid">
        ${FIELDS.map(([key, label]) => `<label class="${['debit', 'credit'].includes(key) && !usesSplit && mapping.amount >= 0 ? 'muted' : ''}">${t(label)}
          <select data-map="${key}">${colOptions(mapping[key])}</select></label>`).join('')}
      </div>
      <label class="switch-row" style="margin-top:10px"><span class="grow">${t('Сумите са в лева (превърни в евро)')}</span><input type="checkbox" class="switch" id="bgn" ${state.bgn ? 'checked' : ''}></label>
      <label class="switch-row"><span class="grow">${t('Положителните суми са приходи')}<br><span class="muted small">${t('Изключи, ако всички суми в колоната са разходи без знак')}</span></span><input type="checkbox" class="switch" id="pos" ${state.positiveIsIncome ? 'checked' : ''}></label>
    </div>

    <div class="card" style="margin-top:12px">
      <div class="card-head"><h2>${t('Първите редове')}</h2></div>
      <div class="preview-table"><table>
        <thead><tr>${table.columns.map((c, i) => `<th>${esc(c)}${tagFor(i)}</th>`).join('')}</tr></thead>
        <tbody>${table.rows.slice(0, 6).map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody>
      </table></div>
    </div>

    <div style="display:flex;gap:8px;margin-top:14px">
      <button class="btn" type="button" id="back">${icon('left', 17)} ${t('Назад')}</button>
      <button class="btn primary" type="button" id="next" style="flex:1">${t('Напред')} ${icon('right', 17)}</button>
    </div>`;

  el.querySelectorAll('[data-map]').forEach(s => s.addEventListener('change', () => {
    state.mapping[s.dataset.map] = Number(s.value);
    drawMapping(el);
  }));
  el.querySelector('#bgn').addEventListener('change', e => { state.bgn = e.target.checked; });
  el.querySelector('#pos').addEventListener('change', e => { state.positiveIsIncome = e.target.checked; });
  el.querySelector('#back').addEventListener('click', () => render(el));
  el.querySelector('#next').addEventListener('click', () => preview(el));
}

/** Малък етикет над колоната в таблицата: каква е тя според съпоставянето. */
function tagFor(i) {
  const f = FIELDS.find(([key]) => state.mapping[key] === i);
  return f ? `<br><span class="badge" style="margin-top:4px">${t(f[1])}</span>` : '';
}

async function preview(el) {
  try {
    const items = await api.post('/api/import/preview', {
      rows: state.table.rows, mapping: state.mapping, bgn: state.bgn, positiveIsIncome: state.positiveIsIncome,
    });
    state.items = items.map(it => ({ ...it, selected: it.ok }));
    state.step = 3;
    drawReview(el, await getCategories());
  } catch (err) { showError(err); }
}

/* ---------------- Стъпка 3: преглед ---------------- */

const SHOW_MAX = 400;

function drawReview(el, categories) {
  const items = state.items;
  const sel = items.filter(i => i.selected);
  const income = sel.filter(i => i.type === 'income').reduce((s, i) => s + i.amount, 0);
  const expense = sel.filter(i => i.type === 'expense').reduce((s, i) => s + i.amount, 0);
  const dups = items.filter(i => i.problem === 'duplicate').length;
  const bad = items.filter(i => !i.ok && i.problem !== 'duplicate').length;

  el.innerHTML = `${head(`${esc(state.file)}`)}
    ${steps(3)}
    <div class="grid kpis">
      <div class="card kpi"><div class="top"><span class="label">${t('За внос')}</span><span class="tile green">${icon('check', 16)}</span></div><div class="value num">${sel.length}</div><div class="delta muted">${t('от {n} реда', { n: items.length })}</div></div>
      <div class="card kpi"><div class="top"><span class="label">${t('Дубликати')}</span><span class="tile amber">${icon('repeat', 16)}</span></div><div class="value num">${dups}</div><div class="delta muted">${t('няма да се внесат')}</div></div>
      <div class="card kpi"><div class="top"><span class="label">${t('Приходи')}</span><span class="tile green">${icon('down', 16)}</span></div><div class="value num income">${eur(income)}</div><div class="delta muted">${bad ? t('{n} реда с грешка', { n: bad }) : '&nbsp;'}</div></div>
      <div class="card kpi"><div class="top"><span class="label">${t('Разходи')}</span><span class="tile red">${icon('up', 16)}</span></div><div class="value num expense">${eur(expense)}</div><div class="delta muted">&nbsp;</div></div>
    </div>

    <div class="card" style="margin-top:12px">
      <div class="card-head"><h2>${t('Записи')}</h2>
        <span class="sec-right"><button class="btn small ghost" id="all">${t('Всички')}</button><button class="btn small ghost" id="none">${t('Нито един')}</button></span></div>
      <div class="tx-list" style="border:none;box-shadow:none;margin:0 -6px">
        ${items.slice(0, SHOW_MAX).map((it, i) => `
          <div class="tx-row" style="cursor:default;${it.ok ? '' : 'opacity:.5'}">
            <input type="checkbox" class="switch" data-pick="${i}" ${it.selected ? 'checked' : ''} ${it.ok ? '' : 'disabled'} aria-label="${t('Внеси')}">
            ${catTile(it.category, 34)}
            <span class="info"><b>${esc(it.description) || '—'}</b>
              <span>${it.date ? fmtDate(it.date) : '?'}${it.problem ? ` · <span class="expense">${t(PROBLEMS[it.problem])}</span>` : ''}</span>
              ${it.ok ? `<select data-cat="${i}" aria-label="${t('Категория')}">${categoryOptions(categories, it.type, it.category)}</select>` : ''}
            </span>
            <span class="amt ${it.type}">${it.amount ? `${it.type === 'income' ? '+' : '−'}${eur(it.amount)}` : '—'}</span>
          </div>`).join('')}
      </div>
      ${items.length > SHOW_MAX ? `<p class="muted small" style="margin-top:8px">${t('Показани са първите {n} реда – останалите също ще бъдат внесени.', { n: SHOW_MAX })}</p>` : ''}
    </div>

    <div style="display:flex;gap:8px;margin-top:14px">
      <button class="btn" type="button" id="back">${icon('left', 17)} ${t('Назад')}</button>
      <button class="btn primary" type="button" id="commit" style="flex:1" ${sel.length ? '' : 'disabled'}>${icon('check', 17)} ${t('Внеси {n} записа', { n: sel.length })}</button>
    </div>`;

  const redraw = () => drawReview(el, categories);
  el.querySelectorAll('[data-pick]').forEach(cb => cb.addEventListener('change', () => { items[Number(cb.dataset.pick)].selected = cb.checked; redraw(); }));
  el.querySelectorAll('[data-cat]').forEach(s => s.addEventListener('change', () => {
    items[Number(s.dataset.cat)].category = s.value;
    redraw();
  }));
  el.querySelector('#all').addEventListener('click', () => { items.forEach(i => { i.selected = i.ok; }); redraw(); });
  el.querySelector('#none').addEventListener('click', () => { items.forEach(i => { i.selected = false; }); redraw(); });
  el.querySelector('#back').addEventListener('click', () => drawMapping(el));
  el.querySelector('#commit').addEventListener('click', async e => {
    e.target.disabled = true;
    try {
      const chosen = items.filter(i => i.selected).map(({ date, amount, type, category, description }) => ({ date, amount, type, category, description }));
      const r = await api.post('/api/import/commit', { items: chosen });
      haptic(20);
      drawDone(el, r);
    } catch (err) { showError(err); e.target.disabled = false; }
  });
}

/* ---------------- Готово ---------------- */

function drawDone(el, r) {
  el.innerHTML = `${head(esc(state.file))}
    <div class="card" style="text-align:center;padding:30px 18px;display:grid;gap:12px;justify-items:center">
      <span class="tile green" style="width:64px;height:64px;border-radius:20px">${icon('check', 32)}</span>
      <h2>${t('Внесени са {n} записа', { n: r.imported })}</h2>
      <p class="muted">${t('Категоризаторът научи новите описания – следващия път ще ги познава още по-добре.')}</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">
        <a class="btn primary" href="#/transactions">${icon('list', 17)} ${t('Виж записите')}</a>
        <a class="btn" href="#/dashboard">${icon('dashboard', 17)} ${t('Табло')}</a>
        <button class="btn danger ghost" id="undo">${t('Отмени вноса')}</button>
      </div>
    </div>`;
  el.querySelector('#undo').addEventListener('click', async () => {
    try {
      const res = await api.del(`/api/import/${r.batch}`);
      toast(t('Изтрити записи: {n}', { n: res.deleted }));
      render(el);
    } catch (err) { showError(err); }
  });
}
