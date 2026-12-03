/**
 * app.js – стартира приложението: вход, навигация, тема, бързо добавяне.
 *
 * Навигацията е с "#" в адреса (hash routing): #/dashboard, #/transactions…
 * Всеки екран е отделен модул в папка views/ с функция render(container).
 *
 * Телефон: горна лента с логото + долна лента с 4 раздела и бутон „+“ в средата.
 * Компютър: странично меню + горна лента с търсачка за бързо добавяне (Ctrl+K).
 */

import { api, getCategories } from './api.js';
import { t, lang, setLang, LANGUAGES, translateStatic } from './i18n.js';
import { getPrefs, updatePrefs } from './prefs.js';
import { icon, logo } from './icons.js';
import { showError, skeleton, esc, setCurrency } from './ui.js';
import { openPalette } from './palette.js';
import { openAddSheet, openMoreSheet } from './actions.js';
import * as dashboard from './views/dashboard.js';
import * as transactions from './views/transactions.js';
import * as scan from './views/scan.js';
import * as forecast from './views/forecast.js';
import * as simulator from './views/simulator.js';
import * as goals from './views/goals.js';
import * as recurring from './views/recurring.js';
import * as report from './views/report.js';
import * as achievements from './views/achievements.js';
import * as settings from './views/settings.js';
import * as importView from './views/import.js';
import * as assistant from './views/assistant.js';
import * as investments from './views/investments.js';

const VIEWS = { dashboard, transactions, scan, forecast, simulator, goals, recurring, report, achievements, settings, import: importView, assistant, investments };
const TITLES = {
  dashboard: 'Преглед', transactions: 'Записи', scan: 'Сканиране', forecast: 'Прогноза', simulator: 'Симулатор',
  goals: 'Цели', recurring: 'Абонаменти', report: 'Месечен отчет', achievements: 'Постижения',
  settings: 'Настройки', import: 'Внос от Excel', assistant: 'Асистент', investments: 'Инвестиции',
};

/* Меню на компютър: [ключ, иконка, текст] или ['label', заглавие] */
const NAV = [
  ['label', 'Общ преглед'],
  ['dashboard', 'dashboard', 'Табло'],
  ['assistant', 'bot', 'AI асистент'],
  ['transactions', 'list', 'Записи'],
  ['scan', 'scan', 'Сканирай'],
  ['report', 'file', 'Месечен отчет'],
  ['label', 'Планиране'],
  ['forecast', 'trend', 'Прогноза'],
  ['simulator', 'sliders', 'Симулатор'],
  ['goals', 'target', 'Цели'],
  ['investments', 'coins', 'Инвестиции'],
  ['recurring', 'repeat', 'Абонаменти'],
  ['achievements', 'trophy', 'Постижения'],
  ['label', 'Профил'],
  ['import', 'upload', 'Внос от Excel'],
  ['settings', 'settings', 'Настройки'],
];
/* Долна лента на телефона */
const TABS = [['dashboard', 'dashboard', 'Табло'], ['transactions', 'list', 'Записи'], ['fab'], ['assistant', 'bot', 'Асистент'], ['more', 'grid', 'Още']];

const authScreen = document.getElementById('auth-screen');
const appEl = document.getElementById('app');
const viewEl = document.getElementById('view');

/* ---------------- Статични части ---------------- */
// Начална страница: лога и иконки в статичния HTML.
document.querySelectorAll('[data-logo]').forEach(el => { el.outerHTML = logo(Number(el.dataset.logo)); });
document.querySelectorAll('#auth-screen [data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon, el.tagName === 'I' ? 16 : 20); });
document.getElementById('auth-close').innerHTML = icon('x', 20);
// Секциите се появяват плавно при превъртане (без анимация, ако потребителят я е изключил).
if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const io = new IntersectionObserver(entries => entries.forEach(e => {
    if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
  }), { threshold: 0.12 });
  document.querySelectorAll('#auth-screen .reveal').forEach(el => io.observe(el));
} else {
  document.querySelectorAll('#auth-screen .reveal').forEach(el => el.classList.add('in'));
}

// Статичните текстове в index.html и избор на език още на входа.
translateStatic();
document.title = t('Fina · Умен финансов анализатор');
// Избор на език: падащо меню със стрелка (иконка свят + код на езика).
{
  const box = document.getElementById('auth-lang');
  const cur = LANGUAGES.find(l => l.id === lang);
  box.innerHTML = `<button type="button" class="lang-btn" aria-haspopup="listbox" aria-expanded="false">${icon('globe', 16)}<span>${cur.short}</span>${icon('chevDown', 14)}</button>
    <ul class="lang-menu" role="listbox" hidden>${LANGUAGES.map(l => `<li role="option" aria-selected="${l.id === lang}"><button type="button" data-lang="${l.id}">${l.label}${l.id === lang ? icon('check', 14) : ''}</button></li>`).join('')}</ul>`;
  const btn = box.querySelector('.lang-btn');
  const menu = box.querySelector('.lang-menu');
  const toggle = open => { menu.hidden = !open; btn.setAttribute('aria-expanded', String(open)); };
  btn.addEventListener('click', e => { e.stopPropagation(); toggle(menu.hidden); });
  document.addEventListener('click', () => toggle(false));
  box.querySelectorAll('[data-lang]').forEach(b => b.addEventListener('click', () => { if (b.dataset.lang !== lang) setLang(b.dataset.lang); else toggle(false); }));
}

function buildChrome(user) {
  // Странично меню (компютър)
  document.getElementById('sidebar').innerHTML = `
    <div class="brand">${logo(36)}<div>Fina<small>${t('Финансов анализатор')}</small></div>
      <button class="icon-btn collapse-btn" type="button" data-mini title="${t('Свий менюто')}" aria-label="${t('Свий менюто')}">${icon('panel', 18)}</button></div>
    ${NAV.map(n => n[0] === 'label'
      ? `<div class="nav-label">${t(n[1])}</div>`
      : `<a href="#/${n[0]}" data-view="${n[0]}" title="${t(n[2])}">${icon(n[1], 19)}<span>${t(n[2])}</span></a>`).join('')}
    <div class="sidebar-footer">
      <div class="avatar">${esc(user.username[0])}</div>
      <div class="who">${esc(user.username)}<small>${t('Личен профил')}</small></div>
      <button class="icon-btn" data-logout title="${t('Изход')}" aria-label="${t('Изход')}">${icon('logout', 18)}</button>
    </div>`;
  appEl.classList.toggle('mini', getPrefs().sidebarMini);

  // Горна лента (компютър)
  document.getElementById('topbar').innerHTML = `
    <button class="search-trigger" data-palette type="button">${icon('sparkles', 18)}
      <span>${t('Бързо добавяне… напр. „кафе 3,50 вчера“')}</span><kbd>Ctrl</kbd><kbd>K</kbd></button>
    <button class="btn primary" data-add type="button">${icon('plus', 18)} ${t('Добави')}</button>
    <button class="icon-btn" data-theme type="button" title="${t('Смени темата')}" aria-label="${t('Смени темата')}"></button>
    <a class="icon-btn" href="#/settings" title="${t('Настройки')}" aria-label="${t('Настройки')}">${icon('settings', 19)}</a>`;

  // Горна лента (телефон)
  document.getElementById('mtop').innerHTML = `
    <a class="brand" href="#/dashboard" style="color:inherit;text-decoration:none">${logo(32)}<span id="mtitle">Fina</span></a>
    <button class="icon-btn" data-theme type="button" aria-label="${t('Смени темата')}"></button>
    <a class="icon-btn" href="#/settings" aria-label="${t('Настройки')}">${icon('settings', 20)}</a>`;

  // Долна лента (телефон)
  document.getElementById('tabbar').innerHTML = TABS.map(tab => tab[0] === 'fab'
    ? `<button class="fab" data-add type="button" aria-label="${t('Добави запис')}">${icon('plus', 28)}</button>`
    : tab[0] === 'more'
      ? `<button class="tab-btn" data-more type="button" data-tab="more">${icon(tab[1], 22)}<span>${t(tab[2])}</span></button>`
      : `<a class="tab-btn" href="#/${tab[0]}" data-tab="${tab[0]}">${icon(tab[1], 22)}<span>${t(tab[2])}</span></a>`).join('');

  appEl.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => openAddSheet()));
  appEl.querySelectorAll('[data-palette]').forEach(b => b.addEventListener('click', openQuick));
  appEl.querySelectorAll('[data-theme]').forEach(b => b.addEventListener('click', toggleTheme));
  appEl.querySelectorAll('[data-logout]').forEach(b => b.addEventListener('click', logout));
  appEl.querySelector('[data-more]').addEventListener('click', () => openMoreSheet({ onLogout: logout, onTheme: toggleTheme }));
  appEl.querySelector('[data-mini]').addEventListener('click', () => {
    const mini = !appEl.classList.contains('mini');
    appEl.classList.toggle('mini', mini);
    updatePrefs({ sidebarMini: mini });
    setTimeout(() => window.dispatchEvent(new Event('resize')), 60); // графиките се преоразмеряват
  });
  paintThemeBtns();
}

/* ---------------- Тема (светла/тъмна) ---------------- */
function paintThemeBtns() {
  const dark = document.documentElement.dataset.theme === 'dark';
  appEl.querySelectorAll('[data-theme]').forEach(b => { b.innerHTML = icon(dark ? 'sun' : 'moon', 20); });
  document.querySelector('meta[name=theme-color]').content = dark ? '#070B14' : '#F4F6FB';
}
function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('theme', next); } catch { /* няма значение */ }
  paintThemeBtns();
  route(); // прерисуваме графиките с новите цветове
}

/* ---------------- Бързо добавяне ---------------- */
const openQuick = () => openPalette(() => route());
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !appEl.hidden) {
    e.preventDefault();
    openQuick();
  }
});
window.addEventListener('data-changed', () => route());

/* ---------------- Вход и регистрация ---------------- */
let authMode = 'login';
document.querySelectorAll('[data-auth-tab]').forEach(btn => {
  btn.addEventListener('click', () => {
    authMode = btn.dataset.authTab;
    document.querySelectorAll('[data-auth-tab]').forEach(b => b.classList.toggle('active', b === btn));
    const login = authMode === 'login';
    document.getElementById('auth-submit').textContent = login ? t('Вход') : t('Създай профил');
    document.getElementById('auth-title').textContent = login ? t('Добре дошъл отново') : t('Създай профил');
    document.querySelector('#auth-form [name=password]').autocomplete = login ? 'current-password' : 'new-password';
  });
});
/* Прозорецът за вход се отваря от бутоните в горната лента и на страницата. */
const authModal = document.getElementById('auth-modal');
function openAuth(mode) {
  authModal.hidden = false;
  document.body.classList.add('modal-open');
  document.querySelector(`[data-auth-tab=${mode === 'register' ? 'register' : 'login'}]`).click();
  if (mode === 'demo') document.getElementById('demo-fill').click();
  setTimeout(() => document.querySelector(mode === 'demo' ? '#auth-submit' : '#auth-form [name=username]').focus(), 50);
}
function closeAuth() {
  authModal.hidden = true;
  document.body.classList.remove('modal-open');
  document.getElementById('auth-error').hidden = true;
}
document.querySelectorAll('[data-open-auth]').forEach(b => b.addEventListener('click', () => openAuth(b.dataset.openAuth)));
document.getElementById('auth-close').addEventListener('click', closeAuth);
authModal.addEventListener('click', e => { if (e.target === authModal) closeAuth(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !authModal.hidden) closeAuth(); });
// Връзките към секциите превъртат плавно, без да пипат адреса (той се ползва за навигацията в приложението).
authScreen.querySelectorAll('a[href^="#"]').forEach(a => a.addEventListener('click', e => {
  e.preventDefault();
  const target = a.getAttribute('href') === '#top' ? document.body : document.querySelector(a.getAttribute('href'));
  target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}));

document.getElementById('demo-fill').addEventListener('click', () => {
  document.querySelector('[data-auth-tab=login]').click();
  document.querySelector('#auth-form [name=username]').value = 'demo';
  document.querySelector('#auth-form [name=password]').value = 'demo1234';
});
document.getElementById('auth-form').addEventListener('submit', async e => {
  e.preventDefault();
  const form = new FormData(e.target);
  const errorEl = document.getElementById('auth-error');
  errorEl.hidden = true;
  try {
    const user = await api.post(authMode === 'login' ? '/api/login' : '/api/register', {
      username: form.get('username'),
      password: form.get('password'),
    });
    closeAuth();
    startApp(user);
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.hidden = false;
  }
});

async function logout() {
  await api.post('/api/logout').catch(() => {});
  showAuth();
}
window.addEventListener('unauthorized', showAuth);
window.addEventListener('logout', logout);

function showAuth() {
  appEl.hidden = true;
  authScreen.hidden = false;
}

async function startApp(user) {
  setCurrency(user.currency);
  buildChrome(user);
  authScreen.hidden = true;
  appEl.hidden = false;
  await getCategories();
  if (!location.hash.startsWith('#/')) location.hash = '#/dashboard';
  else route();
}

/* ---------------- Навигация ---------------- */
async function route() {
  if (appEl.hidden) return;
  const name = location.hash.replace('#/', '').split('?')[0] || 'dashboard';
  const view = VIEWS[name] || dashboard;
  document.querySelectorAll('.sidebar a').forEach(a => a.classList.toggle('active', a.dataset.view === name));
  const inTabs = TABS.some(tab => tab[0] === name);
  document.querySelectorAll('.tab-btn').forEach(a => a.classList.toggle('active', a.dataset.tab === name || (a.dataset.tab === 'more' && !inTabs)));
  const titleEl = document.getElementById('mtitle');
  if (titleEl) titleEl.textContent = name === 'dashboard' ? 'Fina' : t(TITLES[name] || 'Fina');
  if (!viewEl.children.length || viewEl.dataset.view !== name) viewEl.innerHTML = skeleton();
  viewEl.dataset.view = name;
  try {
    await view.render(viewEl);
  } catch (err) {
    if (err.status !== 401) {
      viewEl.innerHTML = `<div class="card empty">${icon('alert', 22)}<br>${esc(err.message)}</div>`;
      showError(err);
    }
  }
}
window.addEventListener('hashchange', () => { route(); window.scrollTo(0, 0); });

/* ---------------- Приложение за телефон (PWA) ---------------- */
// Service Worker-ът кешира интерфейса, за да се отваря бързо и да може да се „инсталира“.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

/* ---------------- Старт ---------------- */
api.get('/api/me').then(startApp).catch(showAuth);
