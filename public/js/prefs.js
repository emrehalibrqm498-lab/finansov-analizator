/**
 * prefs.js – лични настройки на интерфейса, пазени в браузъра:
 *  - кои секции на таблото са скрити или свити
 *  - дали страничното меню е свито (на компютър)
 * Ако браузърът не позволява localStorage (частен режим), всичко работи,
 * просто настройките не се запомнят.
 */

const KEY = 'fina-prefs';

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}
function save(p) {
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* няма значение */ }
}

export function getPrefs() {
  const p = load();
  return { hidden: p.hidden || [], collapsed: p.collapsed || [], sidebarMini: !!p.sidebarMini };
}

export function updatePrefs(change) {
  save({ ...getPrefs(), ...change });
}

/** Обръща състоянието на секция в списък ('hidden' или 'collapsed'). */
export function toggleIn(list, id, on) {
  const p = getPrefs();
  const set = new Set(p[list]);
  if (on ?? !set.has(id)) set.add(id); else set.delete(id);
  updatePrefs({ [list]: [...set] });
}
