import * as db from './db.js';
import {
  toKey, fromKey, addDays, todayKey, isValidKey, uid, fmt, parseNumber,
  buildTotals, dayTotal, isMet, trackerStreak, overallStreak, trackerStart,
  daysUntil, sortTasks, taskToICS, normaliseImport,
} from './logic.js';

const APP_VERSION = '1.0.0';

/* ====================================================================== */
/* State                                                                   */
/* ====================================================================== */

const state = {
  trackers: [],
  entries: [],
  tasks: [],
  totals: new Map(),
  tab: 'today',
  today: todayKey(),
  calMonth: todayKey().slice(0, 7), // YYYY-MM
  selectedDay: todayKey(),
  statsRange: 14,
};

async function load() {
  const [trackers, entries, tasks] = await Promise.all([
    db.getAll('trackers'), db.getAll('entries'), db.getAll('tasks'),
  ]);
  state.trackers = trackers.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  state.entries = entries;
  state.tasks = tasks.sort(sortTasks);
  state.totals = buildTotals(entries);
}

async function refresh() {
  await load();
  render();
}

let askedPersist = false;
function askPersist() {
  // Ask the browser not to evict our data under storage pressure.
  if (askedPersist) return;
  askedPersist = true;
  navigator.storage?.persist?.().catch(() => {});
}

async function save(store, value) {
  await db.put(store, value);
  askPersist();
}

/* ====================================================================== */
/* Helpers                                                                 */
/* ====================================================================== */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

const unitText = (t, n) => `${fmt(n)}${t.unit ? ` ${h(t.unit)}` : ''}`;

function longDate(key, opts = { weekday: 'long', day: 'numeric', month: 'long' }) {
  return fromKey(key).toLocaleDateString(undefined, opts);
}
const shortDate = (key) => longDate(key, { day: 'numeric', month: 'short' });

function relativeDue(task) {
  const d = daysUntil(task, state.today);
  if (d < -1) return `Overdue ${-d} days`;
  if (d === -1) return 'Overdue 1 day';
  if (d === 0) return task.time ? `Today ${task.time}` : 'Today';
  if (d === 1) return task.time ? `Tomorrow ${task.time}` : 'Tomorrow';
  if (d < 7) return `In ${d} days`;
  return longDate(task.deadline, { weekday: 'short', day: 'numeric', month: 'short' });
}

function toast(msg, action) {
  const el = $('#toast');
  el.innerHTML = `<span>${h(msg)}</span>${action ? `<button type="button">${h(action.label)}</button>` : ''}`;
  if (action) el.querySelector('button').onclick = () => { el.classList.remove('show'); action.run(); };
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), action ? 6000 : 2600);
}

function haptic() {
  navigator.vibrate?.(10);
}

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** Save a text file. Uses a download link; falls back to the share sheet. */
async function saveFile(name, mime, text, { preferShare = false } = {}) {
  const file = new File([text], name, { type: mime });
  if (preferShare && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'task';
}

/* ====================================================================== */
/* Icons (inline SVG)                                                      */
/* ====================================================================== */

const ICON = {
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  chevL: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  chevR: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  flame: '<svg viewBox="0 0 24 24" aria-hidden="true" class="flame"><path d="M12 2.5c.6 3.2 3 4.9 4.6 7.1 1.2 1.6 1.9 3.3 1.9 5.2A6.5 6.5 0 0 1 12 21.3a6.5 6.5 0 0 1-6.5-6.5c0-2.3 1-4.2 2.6-5.6.2 1.6.9 2.8 2.1 3.4-.4-3.7.5-7.4 1.8-10.1z"/></svg>',
  cal: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4M12 13v5M9.5 15.5h5"/></svg>',
  up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 14l6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 10l6 6 6-6"/></svg>',
};

const COLORS = ['#ff5a4e', '#ff9f1c', '#f2c230', '#34c759', '#20b5a6', '#3a86ff', '#7b61ff', '#ff4f9a'];
const EMOJIS = ['📚', '🧠', '💻', '✍️', '📖', '🎸', '🥗', '🍎', '💧', '☕', '🏃', '🚶', '💪', '🧘', '😴', '🚭', '💰', '⏱️', '🎯', '🔥'];

const PRESETS = [
  { name: 'Learning', unit: 'h', target: 3, goal: 'atLeast', icon: '📚', color: '#3a86ff' },
  { name: 'Calories', unit: 'kcal', target: 2000, goal: 'atMost', icon: '🥗', color: '#ff9f1c' },
  { name: 'Water', unit: 'glasses', target: 8, goal: 'atLeast', icon: '💧', color: '#20b5a6' },
  { name: 'Steps', unit: 'steps', target: 8000, goal: 'atLeast', icon: '🏃', color: '#34c759' },
  { name: 'Screen time', unit: 'h', target: 2, goal: 'atMost', icon: '📱', color: '#7b61ff' },
];

/* ====================================================================== */
/* Progress ring                                                           */
/* ====================================================================== */

function ring(tracker, t, size = 56) {
  const stroke = 6;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const ratio = tracker.target > 0 ? t.sum / tracker.target : (t.count ? 1 : 0);
  const over = tracker.goal === 'atMost' && t.sum > tracker.target;
  const shown = Math.min(1, Math.max(0, ratio));
  const color = over ? 'var(--danger)' : tracker.color;
  return `
    <svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${tracker.color}" stroke-opacity=".18" stroke-width="${stroke}"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}"
        stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - shown)}"
        transform="rotate(-90 ${size / 2} ${size / 2})" class="ring-fg"/>
    </svg>
    <span class="ring-icon">${h(tracker.icon)}</span>`;
}

/** One-line status for a tracker today. Returns {text, tone}. */
function trackerStatus(tracker, t) {
  if (tracker.goal === 'atMost') {
    if (!t.count) return { text: 'Nothing logged yet', tone: 'muted' };
    const left = tracker.target - t.sum;
    if (left < 0) return { text: `Over by ${unitText(tracker, -left)}`, tone: 'bad' };
    return { text: `${unitText(tracker, left)} left`, tone: 'ok' };
  }
  const left = tracker.target - t.sum;
  if (left <= 0) return { text: 'Target met', tone: 'good' };
  return { text: `${unitText(tracker, left)} to go`, tone: 'muted' };
}

/* ====================================================================== */
/* Today                                                                   */
/* ====================================================================== */

function renderToday() {
  const el = $('#screen-today');
  const { trackers, totals, today } = state;

  const header = `
    <header class="head">
      <div>
        <p class="eyebrow">${h(longDate(today))}</p>
        <h1>Today</h1>
      </div>
      <button class="icon-btn accent" data-action="new-tracker" aria-label="New tracker">${ICON.plus}</button>
    </header>`;

  if (!trackers.length) {
    el.innerHTML = `${header}
      <div class="empty card">
        <div class="empty-mark" aria-hidden="true"><span></span></div>
        <h2>Set your first target</h2>
        <p>A tracker adds up what you log each day and keeps a streak while you hit the target.</p>
        <div class="preset-grid">
          ${PRESETS.map((p, i) => `
            <button class="preset" data-action="preset" data-i="${i}">
              <span class="preset-icon">${p.icon}</span>
              <span><b>${h(p.name)}</b><small>${p.goal === 'atMost' ? 'at most' : 'at least'} ${fmt(p.target)} ${h(p.unit)}</small></span>
            </button>`).join('')}
        </div>
        <button class="btn primary wide" data-action="new-tracker">Create custom tracker</button>
      </div>
      ${dueSoonBlock(true)}`;
    return;
  }

  const overall = overallStreak(trackers, totals, today);
  const metToday = trackers.filter((t) => isMet(t, dayTotal(totals, t.id, today))).length;

  const cards = trackers.map((t) => {
    const tot = dayTotal(totals, t.id, today);
    const st = trackerStreak(t, totals, today);
    const status = trackerStatus(t, tot);
    return `
      <article class="tracker card" data-action="open-tracker" data-id="${h(t.id)}" style="--c:${t.color}">
        <div class="ring-wrap">${ring(t, tot)}</div>
        <div class="tracker-body">
          <h3>${h(t.name)}</h3>
          <p class="amount"><b>${fmt(tot.sum)}</b><span> / ${unitText(t, t.target)}</span></p>
          <p class="status ${status.tone}">${status.tone === 'good' ? ICON.check : ''}${status.text}</p>
        </div>
        <div class="tracker-side">
          <span class="streak-chip ${st.current ? 'on' : ''}" title="Current streak · best ${st.best}">
            ${ICON.flame}<b>${st.current}</b>
          </span>
          <small class="best">best ${st.best}</small>
          <button class="icon-btn small" data-action="quick-log" data-id="${h(t.id)}" aria-label="Log ${h(t.name)}">${ICON.plus}</button>
        </div>
      </article>`;
  }).join('');

  const pending = overall.todayDone
    ? 'Today is in the bag.'
    : trackers.some((t) => t.goal === 'atMost') && metToday === trackers.length
      ? 'On track — “at most” targets settle at midnight.'
      : 'Counting from yesterday until today is done.';

  el.innerHTML = `${header}
    <section class="hero card">
      <div class="hero-main">
        <span class="hero-flame ${overall.current ? 'on' : ''}">${ICON.flame}</span>
        <div>
          <p class="hero-num">${overall.current}<small>day${overall.current === 1 ? '' : 's'}</small></p>
          <p class="hero-label">Overall streak</p>
        </div>
      </div>
      <div class="hero-side">
        <p><b>${overall.best}</b><small>best</small></p>
        <p><b>${metToday}/${trackers.length}</b><small>met today</small></p>
      </div>
      <p class="hero-foot">${h(pending)}</p>
    </section>
    <div class="stack">${cards}</div>
    ${dueSoonBlock(true)}`;
}

/* ====================================================================== */
/* Tracker sheets                                                          */
/* ====================================================================== */

function quickSteps(target) {
  if (target <= 5) return [0.25, 0.5, 1];
  if (target <= 20) return [1, 2, 5];
  if (target <= 100) return [5, 10, 20];
  if (target <= 500) return [25, 50, 100];
  if (target <= 5000) return [100, 250, 500];
  return [500, 1000, 5000];
}

function openLogSheet(trackerId, date = state.today) {
  const t = state.trackers.find((x) => x.id === trackerId);
  if (!t) return;

  const draw = (sheet) => {
    const day = sheet.dataset.date;
    const tot = dayTotal(state.totals, t.id, day);
    const entries = state.entries
      .filter((e) => e.trackerId === t.id && e.date === day)
      .sort((a, b) => (b.at || '').localeCompare(a.at || ''));
    const st = trackerStreak(t, state.totals, state.today);
    const status = trackerStatus(t, tot);
    sheet.querySelector('.log-summary').innerHTML = `
      <div class="ring-wrap big">${ring(t, tot, 76)}</div>
      <div>
        <p class="amount"><b>${fmt(tot.sum)}</b><span> / ${unitText(t, t.target)}</span></p>
        <p class="status ${status.tone}">${status.tone === 'good' ? ICON.check : ''}${status.text}</p>
        <p class="muted small">${t.goal === 'atMost' ? 'At most' : 'At least'} ${unitText(t, t.target)} a day · ${ICON.flame} ${st.current} · best ${st.best}</p>
      </div>`;
    sheet.querySelector('.entry-list').innerHTML = entries.length
      ? entries.map((e) => `
          <li>
            <span><b>${unitText(t, e.value)}</b>${e.at ? `<small>${h(new Date(e.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))}</small>` : ''}</span>
            <button class="icon-btn small ghost" data-del="${h(e.id)}" aria-label="Delete entry">${ICON.x}</button>
          </li>`).join('')
      : `<li class="muted">No entries ${day === state.today ? 'today' : 'on this day'}.</li>`;
    sheet.querySelector('.entries-title').textContent =
      day === state.today ? 'Today’s entries' : `Entries · ${longDate(day, { weekday: 'short', day: 'numeric', month: 'short' })}`;
  };

  const sheet = openSheet(`
    <header class="sheet-head">
      <span class="sheet-icon" style="--c:${t.color}">${h(t.icon)}</span>
      <h2>${h(t.name)}</h2>
      <button class="btn text" data-action="edit">Edit</button>
    </header>
    <div class="log-summary"></div>
    <form class="log-form" autocomplete="off">
      <label class="field">
        <span>Add amount${t.unit ? ` (${h(t.unit)})` : ''}</span>
        <div class="big-input">
          <input name="value" inputmode="decimal" enterkeyhint="done" placeholder="0" required aria-label="Amount">
          <span>${h(t.unit)}</span>
        </div>
      </label>
      <div class="chips">
        ${quickSteps(t.target).map((s) => `<button type="button" class="chip" data-add="${s}">+${fmt(s)}</button>`).join('')}
        ${t.goal === 'atMost' ? '<button type="button" class="chip" data-set="0">Log 0</button>' : ''}
      </div>
      <label class="field inline">
        <span>Date</span>
        <input type="date" name="date" value="${date}" max="${state.today}" required>
      </label>
      <button class="btn primary wide" type="submit">Log</button>
    </form>
    <h3 class="section-title entries-title"></h3>
    <ul class="entry-list list"></ul>
  `);
  sheet.dataset.date = date;
  draw(sheet);

  const form = $('.log-form', sheet);
  const input = form.elements.value;
  if (!matchMedia('(pointer: coarse)').matches) input.focus();

  form.addEventListener('click', (e) => {
    const add = e.target.closest('[data-add]');
    const set = e.target.closest('[data-set]');
    if (add) {
      const cur = parseNumber(input.value);
      input.value = fmtPlain((Number.isFinite(cur) ? cur : 0) + Number(add.dataset.add));
    } else if (set) {
      input.value = set.dataset.set;
    }
  });
  form.elements.date.addEventListener('change', () => {
    if (isValidKey(form.elements.date.value)) {
      sheet.dataset.date = form.elements.date.value;
      draw(sheet);
    }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = parseNumber(input.value);
    const day = form.elements.date.value;
    if (!Number.isFinite(value) || value < 0) { input.focus(); toast('Enter a number'); return; }
    if (!isValidKey(day) || day > state.today) { toast('Pick a day up to today'); return; }
    const before = trackerStreak(t, state.totals, state.today).current;
    await save('entries', { id: uid(), trackerId: t.id, date: day, value, at: new Date().toISOString() });
    await refresh();
    haptic();
    input.value = '';
    sheet.dataset.date = day;
    draw(sheet);
    const after = trackerStreak(t, state.totals, state.today).current;
    toast(after > before ? `Target met — ${after} day streak!` : `Logged ${fmt(value)}${t.unit ? ' ' + t.unit : ''}`);
  });
  $('.entry-list', sheet).addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-del]');
    if (!btn) return;
    const entry = state.entries.find((x) => x.id === btn.dataset.del);
    await db.remove('entries', btn.dataset.del);
    await refresh();
    draw(sheet);
    toast('Entry deleted', entry && {
      label: 'Undo',
      run: async () => { await save('entries', entry); await refresh(); if (sheet.isConnected) draw(sheet); },
    });
  });
  $('[data-action="edit"]', sheet).onclick = () => { closeSheet(); openTrackerForm(t); };
}

const fmtPlain = (n) => String(Math.round(n * 1000) / 1000);

function openTrackerForm(tracker, preset) {
  const editing = !!tracker;
  const t = tracker || {
    name: '', unit: '', target: '', goal: 'atLeast', icon: '🎯', color: COLORS[state.trackers.length % COLORS.length],
    ...(preset || {}),
  };
  const sheet = openSheet(`
    <header class="sheet-head">
      <h2>${editing ? 'Edit tracker' : 'New tracker'}</h2>
      <button class="btn text" data-action="cancel" type="button">Cancel</button>
    </header>
    <form class="tracker-form" autocomplete="off">
      <div class="preview" aria-hidden="true"><span class="sheet-icon big"></span></div>
      <label class="field"><span>Name</span>
        <input name="name" value="${h(t.name)}" placeholder="e.g. Learning" maxlength="60" required></label>
      <div class="row">
        <label class="field"><span>Daily target</span>
          <input name="target" value="${h(t.target)}" inputmode="decimal" placeholder="3" required></label>
        <label class="field"><span>Unit</span>
          <input name="unit" value="${h(t.unit)}" placeholder="hours" maxlength="20"></label>
      </div>
      <fieldset class="field"><legend>Goal</legend>
        <div class="segmented">
          <label><input type="radio" name="goal" value="atLeast" ${t.goal !== 'atMost' ? 'checked' : ''}><span>At least</span></label>
          <label><input type="radio" name="goal" value="atMost" ${t.goal === 'atMost' ? 'checked' : ''}><span>At most</span></label>
        </div>
        <p class="hint goal-hint"></p>
      </fieldset>
      <fieldset class="field"><legend>Icon</legend>
        <div class="emoji-grid">
          ${EMOJIS.map((e) => `<label><input type="radio" name="icon" value="${e}" ${t.icon === e ? 'checked' : ''}><span>${e}</span></label>`).join('')}
        </div>
        <input name="customIcon" class="custom-icon" maxlength="4" placeholder="Or type any emoji" value="${EMOJIS.includes(t.icon) ? '' : h(t.icon)}">
      </fieldset>
      <fieldset class="field"><legend>Color</legend>
        <div class="swatches">
          ${COLORS.map((c) => `<label style="--c:${c}"><input type="radio" name="color" value="${c}" ${t.color === c ? 'checked' : ''} aria-label="${c}"><span></span></label>`).join('')}
        </div>
      </fieldset>
      <button class="btn primary wide" type="submit">${editing ? 'Save' : 'Create tracker'}</button>
      ${editing ? '<button class="btn danger wide" type="button" data-action="delete">Delete tracker</button>' : ''}
    </form>
  `);

  const form = $('.tracker-form', sheet);
  const els = form.elements;
  const currentIcon = () => els.customIcon.value.trim() || els.icon.value || '🎯';
  const sync = () => {
    const prev = $('.preview .sheet-icon', sheet);
    prev.textContent = currentIcon();
    prev.style.setProperty('--c', els.color.value || COLORS[0]);
    const atMost = els.goal.value === 'atMost';
    $('.goal-hint', sheet).textContent = atMost
      ? 'The day counts if you log something and stay at or under the target. Log 0 for a clean day.'
      : 'The day counts once your entries add up to the target.';
  };
  form.addEventListener('input', (e) => {
    if (e.target.name === 'icon') els.customIcon.value = '';
    sync();
  });
  sync();
  if (!editing && !preset && !matchMedia('(pointer: coarse)').matches) els.name.focus();

  $('[data-action="cancel"]', sheet).onclick = closeSheet;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const target = parseNumber(els.target.value);
    const goal = els.goal.value === 'atMost' ? 'atMost' : 'atLeast';
    if (!els.name.value.trim()) { toast('Give it a name'); return; }
    if (!Number.isFinite(target) || target < 0 || (goal === 'atLeast' && target === 0)) {
      toast(goal === 'atLeast' ? 'Target must be above 0' : 'Target must be 0 or more');
      els.target.focus();
      return;
    }
    const record = {
      id: tracker?.id || uid(),
      name: els.name.value.trim(),
      unit: els.unit.value.trim(),
      target,
      goal,
      icon: currentIcon(),
      color: els.color.value || COLORS[0],
      createdAt: tracker?.createdAt || state.today,
      order: tracker?.order ?? (state.trackers.reduce((m, x) => Math.max(m, x.order ?? 0), -1) + 1),
    };
    await save('trackers', record);
    closeSheet();
    await refresh();
    toast(editing ? 'Tracker saved' : `${record.name} added`);
  });
  $('[data-action="delete"]', sheet)?.addEventListener('click', async () => {
    const n = state.entries.filter((x) => x.trackerId === tracker.id).length;
    if (!confirm(`Delete “${tracker.name}” and its ${n} entr${n === 1 ? 'y' : 'ies'}? This can’t be undone.`)) return;
    await db.removeTracker(tracker.id);
    closeSheet();
    await refresh();
    toast('Tracker deleted');
  });
}

/* ====================================================================== */
/* Tasks                                                                   */
/* ====================================================================== */

function taskRow(task) {
  const d = daysUntil(task, state.today);
  const tone = task.done ? 'muted' : d < 0 ? 'bad' : d <= 3 ? 'warn' : 'muted';
  return `
    <li class="task ${task.done ? 'done' : ''}" data-action="open-task" data-id="${h(task.id)}">
      <button class="check" data-action="toggle-task" data-id="${h(task.id)}" role="checkbox"
        aria-checked="${task.done}" aria-label="Mark ${h(task.title)} ${task.done ? 'not done' : 'done'}">${ICON.check}</button>
      <span class="task-body">
        <b>${h(task.title)}</b>
        ${task.notes ? `<small class="notes">${h(task.notes)}</small>` : ''}
      </span>
      <span class="due ${tone}">${h(task.done ? shortDate(task.deadline) : relativeDue(task))}</span>
    </li>`;
}

/** Overdue + due within 3 days. `compact` is used on the Today screen. */
function dueSoonBlock(compact = false) {
  const open = state.tasks.filter((t) => !t.done);
  const overdue = open.filter((t) => daysUntil(t, state.today) < 0);
  const soon = open.filter((t) => { const d = daysUntil(t, state.today); return d >= 0 && d <= 3; });
  if (compact && !overdue.length && !soon.length) return '';
  const list = [...overdue, ...soon];
  return `
    <section class="due-soon">
      <h3 class="section-title">Due soon <small>next 3 days</small>
        ${compact ? '<button class="btn text small" data-action="go-tasks">All tasks</button>' : ''}</h3>
      ${list.length
        ? `<ul class="list card tasks">${list.map(taskRow).join('')}</ul>`
        : '<p class="card muted pad">Nothing due in the next 3 days.</p>'}
    </section>`;
}

function weekStart() {
  try {
    const info = new Intl.Locale(navigator.language).weekInfo || new Intl.Locale(navigator.language).getWeekInfo?.();
    if (info?.firstDay) return info.firstDay % 7; // 1 = Monday … 7 = Sunday → 0
  } catch { /* ignore */ }
  return 0;
}

function calendar() {
  const [y, m] = state.calMonth.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const ws = weekStart();
  const offset = (first.getDay() - ws + 7) % 7;
  const daysInMonth = new Date(y, m, 0).getDate();
  const byDay = new Map();
  for (const t of state.tasks) {
    if (!byDay.has(t.deadline)) byDay.set(t.deadline, []);
    byDay.get(t.deadline).push(t);
  }
  const names = [...Array(7)].map((_, i) =>
    new Date(2024, 0, 7 + ((i + ws) % 7)).toLocaleDateString(undefined, { weekday: 'narrow' }));

  let cells = '';
  for (let i = 0; i < offset; i++) cells += '<span class="cal-pad"></span>';
  for (let d = 1; d <= daysInMonth; d++) {
    const key = toKey(new Date(y, m - 1, d));
    const list = byDay.get(key) || [];
    const openCount = list.filter((t) => !t.done).length;
    const overdue = openCount && key < state.today;
    const cls = [
      'cal-day',
      key === state.today && 'today',
      key === state.selectedDay && 'selected',
      overdue && 'overdue',
    ].filter(Boolean).join(' ');
    const dots = list.slice(0, 3).map((t) => `<i class="${t.done ? 'done' : ''}"></i>`).join('');
    const label = `${longDate(key)}${list.length ? `, ${list.length} task${list.length > 1 ? 's' : ''} due` : ''}`;
    cells += `<button class="${cls}" data-action="pick-day" data-day="${key}" aria-label="${h(label)}" aria-pressed="${key === state.selectedDay}">
      <span>${d}</span><span class="dots">${dots}</span></button>`;
  }
  const title = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  return `
    <section class="calendar card">
      <header class="cal-head">
        <h3>${h(title)}</h3>
        <div>
          <button class="icon-btn small ghost" data-action="cal-prev" aria-label="Previous month">${ICON.chevL}</button>
          <button class="btn text small" data-action="cal-today">Today</button>
          <button class="icon-btn small ghost" data-action="cal-next" aria-label="Next month">${ICON.chevR}</button>
        </div>
      </header>
      <div class="cal-grid cal-names" aria-hidden="true">${names.map((n) => `<span>${h(n)}</span>`).join('')}</div>
      <div class="cal-grid">${cells}</div>
    </section>`;
}

function renderTasks() {
  const el = $('#screen-tasks');
  const dayTasks = state.tasks.filter((t) => t.deadline === state.selectedDay);
  const upcoming = state.tasks.filter((t) => !t.done && daysUntil(t, state.today) > 3);
  const done = state.tasks.filter((t) => t.done).reverse();

  el.innerHTML = `
    <header class="head">
      <div><p class="eyebrow">${state.tasks.filter((t) => !t.done).length} open</p><h1>Tasks</h1></div>
      <button class="icon-btn accent" data-action="new-task" aria-label="New task">${ICON.plus}</button>
    </header>
    ${dueSoonBlock(false)}
    ${calendar()}
    <section>
      <h3 class="section-title">${h(state.selectedDay === state.today ? 'Due today' : longDate(state.selectedDay))}
        <button class="btn text small" data-action="new-task-day">Add</button></h3>
      ${dayTasks.length
        ? `<ul class="list card tasks">${dayTasks.map(taskRow).join('')}</ul>`
        : '<p class="card muted pad">Nothing due this day.</p>'}
    </section>
    ${upcoming.length ? `
      <section>
        <h3 class="section-title">Later</h3>
        <ul class="list card tasks">${upcoming.map(taskRow).join('')}</ul>
      </section>` : ''}
    ${done.length ? `
      <details class="done-group">
        <summary class="section-title">Completed <small>${done.length}</small></summary>
        <ul class="list card tasks">${done.map(taskRow).join('')}</ul>
      </details>` : ''}`;
}

function openTaskForm(task, day) {
  const editing = !!task;
  const t = task || { title: '', notes: '', deadline: day || state.today, time: '', done: false };
  const sheet = openSheet(`
    <header class="sheet-head">
      <h2>${editing ? 'Task' : 'New task'}</h2>
      <button class="btn text" data-action="cancel" type="button">Cancel</button>
    </header>
    <form class="task-form" autocomplete="off">
      <label class="field"><span>Title</span>
        <input name="title" value="${h(t.title)}" placeholder="What needs doing?" maxlength="200" required></label>
      <label class="field"><span>Notes</span>
        <textarea name="notes" rows="3" placeholder="Optional details">${h(t.notes)}</textarea></label>
      <div class="row">
        <label class="field"><span>Deadline</span>
          <input type="date" name="deadline" value="${h(t.deadline)}" required></label>
        <label class="field"><span>Time <small>optional</small></span>
          <input type="time" name="time" value="${h(t.time)}"></label>
      </div>
      ${editing ? `
        <label class="toggle"><input type="checkbox" name="done" ${t.done ? 'checked' : ''}><span>Done</span></label>` : ''}
      <button class="btn primary wide" type="submit">${editing ? 'Save' : 'Add task'}</button>
      <button class="btn wide" type="button" data-action="ics">${ICON.cal} Add to Calendar</button>
      <p class="hint center">Downloads an .ics event with a reminder 3 days before the deadline.</p>
      ${editing ? '<button class="btn danger wide" type="button" data-action="delete">Delete task</button>' : ''}
    </form>
  `);
  const form = $('.task-form', sheet);
  const els = form.elements;
  if (!editing && !matchMedia('(pointer: coarse)').matches) els.title.focus();

  const collect = () => {
    const title = els.title.value.trim();
    if (!title) { toast('Give the task a title'); els.title.focus(); return null; }
    if (!isValidKey(els.deadline.value)) { toast('Pick a deadline'); return null; }
    return {
      id: task?.id || uid(),
      title,
      notes: els.notes.value.trim(),
      deadline: els.deadline.value,
      time: els.time.value || '',
      done: editing ? els.done.checked : false,
      createdAt: task?.createdAt || new Date().toISOString(),
    };
  };

  $('[data-action="cancel"]', sheet).onclick = closeSheet;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const record = collect();
    if (!record) return;
    await save('tasks', record);
    state.selectedDay = record.deadline;
    state.calMonth = record.deadline.slice(0, 7);
    closeSheet();
    await refresh();
    toast(editing ? 'Task saved' : 'Task added');
  });
  $('[data-action="ics"]', sheet).onclick = async () => {
    const record = collect();
    if (!record) return;
    // Save first so the calendar event and the app agree on the task.
    await save('tasks', record);
    task = record;
    await refresh();
    await saveFile(`${slug(record.title)}.ics`, 'text/calendar', taskToICS(record));
  };
  $('[data-action="delete"]', sheet)?.addEventListener('click', async () => {
    await db.remove('tasks', task.id);
    closeSheet();
    await refresh();
    const removed = task;
    toast('Task deleted', { label: 'Undo', run: async () => { await save('tasks', removed); await refresh(); } });
  });
}

async function toggleTask(id) {
  const t = state.tasks.find((x) => x.id === id);
  if (!t) return;
  await save('tasks', { ...t, done: !t.done });
  haptic();
  await refresh();
}

/* ====================================================================== */
/* Stats                                                                   */
/* ====================================================================== */

/** Clean y-axis maximum and tick step. */
function niceScale(max) {
  if (max <= 0) return { top: 1, step: 0.5 };
  const raw = max / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  return { top: Math.ceil(max / step) * step, step };
}

const compactNum = (n) =>
  Math.abs(n) >= 10000 ? `${fmt(Math.round(n / 100) / 10)}K`
    : Math.abs(n) >= 100 ? fmt(Math.round(n))
      : Math.abs(n) >= 10 ? fmt(Math.round(n * 10) / 10)
        : fmt(n);

function barChart(tracker, days) {
  const W = 340, H = 150, padL = 34, padR = 6, padT = 10, padB = 22;
  const values = days.map((d) => dayTotal(state.totals, tracker.id, d));
  const { top, step } = niceScale(Math.max(tracker.target, ...values.map((v) => v.sum)) * 1.05);
  const iw = W - padL - padR;
  const ih = H - padT - padB;
  const band = iw / days.length;
  const gap = days.length > 45 ? 1 : 2;
  const bw = Math.min(24, Math.max(1.5, band - gap));
  const y = (v) => padT + ih - (v / top) * ih;
  const r = Math.min(4, bw / 2);

  let grid = '';
  for (let v = 0; v <= top + 1e-9; v += step) {
    grid += `<line x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}" class="grid"/>
      <text x="${padL - 6}" y="${y(v) + 3.5}" class="axis" text-anchor="end">${compactNum(v)}</text>`;
  }
  const bars = values.map((v, i) => {
    const x = padL + i * band + (band - bw) / 2;
    const hgt = (v.sum / top) * ih;
    if (hgt <= 0) return '';
    const met = isMet(tracker, v);
    const rr = Math.min(r, hgt);
    // Rounded top, square base.
    const path = `M${x},${y(0)} V${y(v.sum) + rr} Q${x},${y(v.sum)} ${x + rr},${y(v.sum)} H${x + bw - rr} Q${x + bw},${y(v.sum)} ${x + bw},${y(v.sum) + rr} V${y(0)} Z`;
    return `<path d="${path}" fill="${tracker.color}" fill-opacity="${met ? 1 : 0.38}"/>`;
  }).join('');
  const ty = y(tracker.target);
  const labelIdx = [0, Math.floor((days.length - 1) / 2), days.length - 1];
  const xLabels = [...new Set(labelIdx)].map((i, n, arr) => {
    const anchor = n === 0 ? 'start' : n === arr.length - 1 ? 'end' : 'middle';
    const x = n === 0 ? padL : n === arr.length - 1 ? W - padR : padL + i * band + band / 2;
    return `<text x="${x}" y="${H - 6}" class="axis" text-anchor="${anchor}">${h(shortDate(days[i]))}</text>`;
  }).join('');

  const data = days.map((d, i) => [d, values[i].sum, values[i].count, isMet(tracker, values[i]) ? 1 : 0]);
  return `
    <div class="chart" data-chart='${h(JSON.stringify({ id: tracker.id, padL, band, W, data }))}'>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${h(`${tracker.name}: daily totals for the last ${days.length} days, target ${fmt(tracker.target)} ${tracker.unit}`)}">
        ${grid}
        ${bars}
        <line x1="${padL}" x2="${W - padR}" y1="${ty}" y2="${ty}" class="target-line"/>
        <text x="${W - padR}" y="${ty - 4}" class="axis target-label" text-anchor="end">target ${compactNum(tracker.target)}</text>
        ${xLabels}
        <rect class="hover-col" x="0" y="${padT}" width="${Math.max(bw, 2)}" height="${ih}" visibility="hidden"/>
      </svg>
    </div>`;
}

/** Heatmap of the last N weeks: share of trackers that met their target each day. */
function heatmap(weeks = 15) {
  const { trackers, totals, today } = state;
  const ws = weekStart();
  const t0 = fromKey(today);
  const back = (t0.getDay() - ws + 7) % 7;
  const start = addDays(today, -back - (weeks - 1) * 7);
  const starts = new Map(trackers.map((t) => [t.id, trackerStart(t, totals)]));
  let cells = '';
  for (let w = 0; w < weeks; w++) {
    for (let d = 0; d < 7; d++) {
      const key = addDays(start, w * 7 + d);
      const pos = `grid-column:${w + 1};grid-row:${d + 1}`;
      if (key > today) { cells += `<span class="hm-cell future" style="${pos}"></span>`; continue; }
      const active = trackers.filter((t) => starts.get(t.id) <= key);
      const met = active.filter((t) => isMet(t, dayTotal(totals, t.id, key))).length;
      const ratio = active.length ? met / active.length : -1;
      const level = ratio < 0 ? 'none' : ratio === 0 ? 0 : ratio === 1 ? 4 : Math.ceil(ratio * 3);
      const label = `${longDate(key, { weekday: 'short', day: 'numeric', month: 'short' })}: ${active.length ? `${met} of ${active.length} met` : 'no trackers'}`;
      cells += `<span class="hm-cell l${level} ${key === today ? 'is-today' : ''}" style="${pos}" data-tip="${h(label)}"></span>`;
    }
  }
  return `
    <div class="heatmap" style="--weeks:${weeks}">${cells}</div>
    <div class="hm-legend"><span>Fewer met</span>${[0, 1, 2, 3, 4].map((l) => `<i class="hm-cell l${l}"></i>`).join('')}<span>All met</span></div>`;
}

function renderStats() {
  const el = $('#screen-stats');
  const { trackers, totals, today, statsRange } = state;
  const header = `
    <header class="head"><div><p class="eyebrow">History</p><h1>Stats</h1></div></header>`;
  if (!trackers.length) {
    el.innerHTML = `${header}<p class="card muted pad">Create a tracker on the Today tab and your history will show up here.</p>`;
    return;
  }
  const days = [...Array(statsRange)].map((_, i) => addDays(today, i - statsRange + 1));
  const overall = overallStreak(trackers, totals, today);
  const finished = days.filter((d) => d < today);
  const starts = new Map(trackers.map((t) => [t.id, trackerStart(t, totals)]));
  const allMetDays = finished.filter((d) => {
    const active = trackers.filter((t) => starts.get(t.id) <= d);
    return active.length && active.every((t) => isMet(t, dayTotal(totals, t.id, d)));
  }).length;
  const trackedDays = finished.filter((d) => trackers.some((t) => starts.get(t.id) <= d)).length;

  const perTracker = trackers.map((t) => {
    const st = trackerStreak(t, totals, today);
    const tStart = starts.get(t.id);
    const counted = finished.filter((d) => d >= tStart);
    const met = counted.filter((d) => isMet(t, dayTotal(totals, t.id, d))).length;
    const logged = days.filter((d) => dayTotal(totals, t.id, d).count > 0);
    const avg = logged.length ? logged.reduce((s, d) => s + dayTotal(totals, t.id, d).sum, 0) / logged.length : 0;
    return `
      <section class="card stat-card" style="--c:${t.color}">
        <header class="stat-head">
          <span class="sheet-icon">${h(t.icon)}</span>
          <div><h3>${h(t.name)}</h3><p class="muted small">${t.goal === 'atMost' ? 'At most' : 'At least'} ${unitText(t, t.target)} a day</p></div>
        </header>
        <div class="tiles">
          <div><small>Daily avg</small><b>${compactNum(avg)}</b></div>
          <div><small>Days met</small><b>${counted.length ? Math.round((met / counted.length) * 100) : 0}%</b><small>${met} of ${counted.length}</small></div>
          <div><small>Streak</small><b>${st.current}</b><small>best ${st.best}</small></div>
        </div>
        ${barChart(t, days)}
        <p class="chart-key"><i class="met"></i>Met <i class="missed"></i>Missed <i class="tline"></i>Target</p>
      </section>`;
  }).join('');

  el.innerHTML = `${header}
    <div class="segmented range" role="radiogroup" aria-label="Range">
      ${[7, 14, 30, 90].map((n) => `<label><input type="radio" name="range" value="${n}" ${n === statsRange ? 'checked' : ''}><span>${n} days</span></label>`).join('')}
    </div>
    <section class="card stat-card">
      <header class="stat-head"><div><h3>All targets</h3><p class="muted small">Days every tracker hit its target</p></div></header>
      <div class="tiles">
        <div><small>Overall streak</small><b>${overall.current}</b></div>
        <div><small>Best</small><b>${overall.best}</b></div>
        <div><small>All met · ${statsRange}d</small><b>${trackedDays ? Math.round((allMetDays / trackedDays) * 100) : 0}%</b><small>${allMetDays} of ${trackedDays}</small></div>
      </div>
      ${heatmap()}
    </section>
    ${perTracker}
    <p class="hint center">Today is excluded from “days met” until it’s over.</p>`;
}

/* Chart tooltips: tap or drag across a chart to inspect a day. */
function chartPointer(e) {
  const chart = e.target.closest('.chart');
  const tip = $('#tooltip');
  if (!chart) return;
  const info = JSON.parse(chart.dataset.chart);
  const tracker = state.trackers.find((t) => t.id === info.id);
  const svg = chart.querySelector('svg');
  const box = svg.getBoundingClientRect();
  const scale = box.width / info.W;
  const x = (e.clientX - box.left) / scale;
  const i = Math.max(0, Math.min(info.data.length - 1, Math.floor((x - info.padL) / info.band)));
  const [day, sum, count, met] = info.data[i];
  const col = svg.querySelector('.hover-col');
  const bw = parseFloat(col.getAttribute('width'));
  col.setAttribute('x', info.padL + i * info.band + (info.band - bw) / 2);
  col.setAttribute('visibility', 'visible');
  const statusText = !count && tracker.goal === 'atMost' ? 'Not logged' : met ? 'Met' : day === state.today ? 'In progress' : 'Missed';
  tip.innerHTML = `<small>${h(longDate(day, { weekday: 'short', day: 'numeric', month: 'short' }))}</small>
    <b>${unitText(tracker, sum)}</b><small>${statusText}</small>`;
  showTip(box.left + (info.padL + i * info.band + info.band / 2) * scale, box.top);
}

function showTip(cx, top) {
  const tip = $('#tooltip');
  tip.hidden = false;
  const w = tip.offsetWidth;
  const left = Math.max(8, Math.min(window.innerWidth - w - 8, cx - w / 2));
  tip.style.left = `${left}px`;
  tip.style.top = `${Math.max(8, top - tip.offsetHeight - 6) + window.scrollY}px`;
}

function hideTip() {
  $('#tooltip').hidden = true;
  $$('.hover-col').forEach((c) => c.setAttribute('visibility', 'hidden'));
}

/* ====================================================================== */
/* Settings                                                                */
/* ====================================================================== */

async function renderSettings() {
  const el = $('#screen-settings');
  const persisted = await navigator.storage?.persisted?.().catch(() => false);
  const est = await navigator.storage?.estimate?.().catch(() => null);
  const counts = `${state.trackers.length} trackers · ${state.entries.length} entries · ${state.tasks.length} tasks`;

  el.innerHTML = `
    <header class="head"><div><p class="eyebrow">Target ${APP_VERSION}</p><h1>Settings</h1></div></header>

    <section>
      <h3 class="section-title">Trackers
        <button class="btn text small" data-action="new-tracker">Add</button></h3>
      ${state.trackers.length ? `
        <ul class="list card">
          ${state.trackers.map((t, i) => `
            <li class="setting-tracker">
              <button class="row-btn" data-action="edit-tracker" data-id="${h(t.id)}">
                <span class="sheet-icon" style="--c:${t.color}">${h(t.icon)}</span>
                <span><b>${h(t.name)}</b><small>${t.goal === 'atMost' ? 'At most' : 'At least'} ${unitText(t, t.target)}</small></span>
              </button>
              <span class="order">
                <button class="icon-btn small ghost" data-action="move" data-id="${h(t.id)}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move ${h(t.name)} up">${ICON.up}</button>
                <button class="icon-btn small ghost" data-action="move" data-id="${h(t.id)}" data-dir="1" ${i === state.trackers.length - 1 ? 'disabled' : ''} aria-label="Move ${h(t.name)} down">${ICON.down}</button>
              </span>
            </li>`).join('')}
        </ul>` : '<p class="card muted pad">No trackers yet.</p>'}
    </section>

    <section>
      <h3 class="section-title">Data</h3>
      <div class="card list">
        <button class="row-btn" data-action="export"><span><b>Export backup</b><small>${h(counts)}</small></span>${ICON.chevR}</button>
        <label class="row-btn" for="import-file"><span><b>Import backup</b><small>Replaces everything on this device</small></span>${ICON.chevR}</label>
        <input id="import-file" type="file" accept="application/json,.json" hidden>
        <button class="row-btn danger" data-action="erase"><span><b>Erase all data</b></span></button>
      </div>
      <p class="hint">Data lives only on this device, in the app’s own storage${persisted ? ' (protected from automatic clean-up)' : ''}${est?.usage ? ` · ${(est.usage / 1024).toFixed(0)} KB used` : ''}. Export a backup now and then.</p>
    </section>

    ${!isStandalone() && isIOS() ? `
      <section class="card pad install">
        <b>Install on your iPhone</b>
        <p class="muted small">Tap the Share button in Safari, then “Add to Home Screen”. Note: the installed app keeps its own data, separate from Safari — use export/import to move it.</p>
      </section>` : ''}
  `;
}

async function exportData() {
  const data = await db.exportAll();
  const payload = { app: 'target', version: 1, exportedAt: new Date().toISOString(), data };
  await saveFile(`target-backup-${state.today}.json`, 'application/json', JSON.stringify(payload, null, 2), {
    preferShare: isIOS(),
  });
}

async function importData(file) {
  let parsed;
  try {
    parsed = normaliseImport(JSON.parse(await file.text()));
  } catch (err) {
    toast(err instanceof SyntaxError ? 'That file isn’t valid JSON' : err.message);
    return;
  }
  const msg = `Import ${parsed.trackers.length} trackers, ${parsed.entries.length} entries and ${parsed.tasks.length} tasks?\n\nThis replaces all data currently in the app.`;
  if (!confirm(msg)) return;
  await db.replaceAll(parsed);
  askPersist();
  await refresh();
  toast('Backup imported');
}

async function eraseAll() {
  if (!confirm('Erase all trackers, entries and tasks on this device? Export a backup first if you might want them back.')) return;
  await db.replaceAll({ trackers: [], entries: [], tasks: [] });
  await refresh();
  toast('All data erased');
}

async function moveTracker(id, dir) {
  const list = [...state.trackers];
  const i = list.findIndex((t) => t.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  await Promise.all(list.map((t, order) => (t.order === order ? null : db.put('trackers', { ...t, order }))));
  await refresh();
}

/* ====================================================================== */
/* Sheets                                                                  */
/* ====================================================================== */

let lastFocus = null;
let sheetToken = 0;

function openSheet(html) {
  closeSheet(true);
  sheetToken++;
  lastFocus = document.activeElement;
  const root = $('#sheet-root');
  root.innerHTML = `
    <div class="backdrop" data-close></div>
    <div class="sheet" role="dialog" aria-modal="true">
      <div class="grabber" data-close aria-hidden="true"></div>
      ${html}
    </div>`;
  document.body.classList.add('sheet-open');
  requestAnimationFrame(() => root.classList.add('open'));
  const sheet = $('.sheet', root);
  const label = sheet.querySelector('h2');
  if (label) { label.id = 'sheet-title'; sheet.setAttribute('aria-labelledby', 'sheet-title'); }
  return sheet;
}

function closeSheet(immediate = false) {
  const root = $('#sheet-root');
  if (!root.firstElementChild) return;
  document.body.classList.remove('sheet-open');
  if (immediate) { root.classList.remove('open'); root.innerHTML = ''; return; }
  root.classList.remove('open');
  const token = sheetToken;
  setTimeout(() => { if (token === sheetToken) root.innerHTML = ''; }, 260);
  lastFocus?.focus?.({ preventScroll: true });
}

/* Swipe the sheet down to dismiss. */
function enableSheetDrag() {
  let startY = 0, dy = 0, sheet = null;
  document.addEventListener('touchstart', (e) => {
    const s = e.target.closest('.sheet');
    if (!s || s.scrollTop > 0 || e.target.closest('input, textarea, .chart')) { sheet = null; return; }
    sheet = s; startY = e.touches[0].clientY; dy = 0;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!sheet) return;
    dy = e.touches[0].clientY - startY;
    if (dy > 0 && sheet.scrollTop <= 0) sheet.style.transform = `translateY(${dy}px)`;
  }, { passive: true });
  document.addEventListener('touchend', () => {
    if (!sheet) return;
    sheet.style.transform = '';
    if (dy > 110) closeSheet();
    sheet = null;
  });
}

/* ====================================================================== */
/* Rendering & routing                                                     */
/* ====================================================================== */

function render() {
  for (const s of $$('.screen')) s.hidden = s.dataset.screen !== state.tab;
  for (const b of $$('.tab')) {
    if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  hideTip();
  if (state.tab === 'today') renderToday();
  else if (state.tab === 'tasks') renderTasks();
  else if (state.tab === 'stats') renderStats();
  else renderSettings();
}

function go(tab) {
  if (state.tab === tab) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  state.tab = tab;
  history.replaceState(null, '', `#${tab}`);
  window.scrollTo(0, 0);
  render();
}

function shiftMonth(n) {
  const [y, m] = state.calMonth.split('-').map(Number);
  state.calMonth = toKey(new Date(y, m - 1 + n, 1)).slice(0, 7);
  render();
}

function bindEvents() {
  $('.tabbar').addEventListener('click', (e) => {
    const b = e.target.closest('.tab');
    if (b) go(b.dataset.tab);
  });

  $('#app').addEventListener('click', async (e) => {
    const a = e.target.closest('[data-action]');
    if (!a) return;
    const { action, id } = a.dataset;
    switch (action) {
      case 'new-tracker': openTrackerForm(); break;
      case 'preset': openTrackerForm(null, PRESETS[Number(a.dataset.i)]); break;
      case 'open-tracker': openLogSheet(id); break;
      case 'quick-log': e.stopPropagation(); openLogSheet(id); break;
      case 'edit-tracker': openTrackerForm(state.trackers.find((t) => t.id === id)); break;
      case 'move': await moveTracker(id, Number(a.dataset.dir)); break;
      case 'go-tasks': go('tasks'); break;
      case 'new-task': openTaskForm(); break;
      case 'new-task-day': openTaskForm(null, state.selectedDay); break;
      case 'open-task': openTaskForm(state.tasks.find((t) => t.id === id)); break;
      case 'toggle-task': e.stopPropagation(); await toggleTask(id); break;
      case 'pick-day': state.selectedDay = a.dataset.day; render(); break;
      case 'cal-prev': shiftMonth(-1); break;
      case 'cal-next': shiftMonth(1); break;
      case 'cal-today': state.calMonth = state.today.slice(0, 7); state.selectedDay = state.today; render(); break;
      case 'export': await exportData(); break;
      case 'erase': await eraseAll(); break;
    }
  });

  $('#app').addEventListener('change', (e) => {
    if (e.target.name === 'range') { state.statsRange = Number(e.target.value); render(); }
    if (e.target.id === 'import-file' && e.target.files[0]) {
      importData(e.target.files[0]);
      e.target.value = '';
    }
  });

  // Chart + heatmap inspection.
  $('#app').addEventListener('pointerdown', (e) => { if (e.target.closest('.chart')) chartPointer(e); });
  $('#app').addEventListener('pointermove', (e) => {
    if (e.target.closest('.chart') && (e.pointerType === 'mouse' || e.buttons)) chartPointer(e);
  });
  $('#app').addEventListener('pointerover', (e) => {
    const cell = e.target.closest('[data-tip]');
    if (!cell) return;
    $('#tooltip').innerHTML = `<small>${h(cell.dataset.tip)}</small>`;
    const r = cell.getBoundingClientRect();
    showTip(r.left + r.width / 2, r.top);
  });
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.chart, [data-tip]')) hideTip();
  });
  $('#app').addEventListener('pointerleave', hideTip);
  window.addEventListener('scroll', hideTip, { passive: true });

  // Sheet: backdrop/grabber close, Escape close, row clicks inside sheets bubble here.
  $('#sheet-root').addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) closeSheet();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeSheet();
  });
  enableSheetDrag();

  // Day rollover: re-render when the date changes (app left open overnight,
  // or resumed from the background the next day).
  const checkDay = () => {
    const k = todayKey();
    if (k !== state.today) {
      if (state.selectedDay === state.today) state.selectedDay = k;
      state.today = k;
      render();
    }
  };
  setInterval(checkDay, 30000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { checkDay(); refresh(); }
  });
}

/* ====================================================================== */
/* Service worker                                                          */
/* ====================================================================== */

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    });
  }).catch((err) => console.warn('Service worker registration failed', err));
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) toast('Target was updated', { label: 'Reload', run: () => location.reload() });
  });
}

/* ====================================================================== */
/* Boot                                                                    */
/* ====================================================================== */

async function boot() {
  const fromHash = location.hash.slice(1);
  if (['today', 'tasks', 'stats', 'settings'].includes(fromHash)) state.tab = fromHash;
  bindEvents();
  try {
    await load();
  } catch (err) {
    console.error(err);
    $('#screen-today').innerHTML = `<div class="card pad"><h2>Storage unavailable</h2>
      <p class="muted">Target couldn’t open its database (${h(err.message)}). Private browsing can block storage.</p></div>`;
    return;
  }
  render();
  registerSW();
}

boot();
