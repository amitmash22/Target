// Pure functions: dates, daily totals, streaks, .ics generation, import validation.
// Nothing here touches the DOM or IndexedDB, so it is easy to reason about.

/* ---------- Dates (always local time, keyed as YYYY-MM-DD) ---------- */

const pad = (n) => String(n).padStart(2, '0');

export function toKey(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function fromKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(key, n) {
  const d = fromKey(key);
  d.setDate(d.getDate() + n);
  return toKey(d);
}

export function todayKey() {
  return toKey(new Date());
}

/** Whole days from a to b (b - a). DST-safe because both are local midnights rounded. */
export function daysBetween(a, b) {
  return Math.round((fromKey(b) - fromKey(a)) / 86400000);
}

export function isValidKey(key) {
  return typeof key === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(key) && toKey(fromKey(key)) === key;
}

/* ---------- Ids & numbers ---------- */

export function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

const nf = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
export const fmt = (n) => nf.format(Math.round(n * 100) / 100);

export function parseNumber(str) {
  if (typeof str === 'number') return str;
  const n = parseFloat(String(str).trim().replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}

/* ---------- Daily totals ---------- */

/** Map<trackerId, Map<dateKey, {sum, count}>> */
export function buildTotals(entries) {
  const totals = new Map();
  for (const e of entries) {
    let byDay = totals.get(e.trackerId);
    if (!byDay) totals.set(e.trackerId, (byDay = new Map()));
    const t = byDay.get(e.date) || { sum: 0, count: 0 };
    t.sum += e.value;
    t.count += 1;
    byDay.set(e.date, t);
  }
  return totals;
}

export function dayTotal(totals, trackerId, key) {
  return totals.get(trackerId)?.get(key) || { sum: 0, count: 0 };
}

/**
 * Was the target met on a day?
 * "At least": the sum reached the target.
 * "At most":  something was logged and the sum stayed within the target
 *             (an empty day means "not tracked", not "perfect").
 */
export function isMet(tracker, t) {
  if (tracker.goal === 'atMost') return t.count > 0 && t.sum <= tracker.target;
  return t.sum >= tracker.target;
}

/**
 * Is today already settled as met? Only "at least" goals can be settled
 * before the day ends; an "at most" goal can still be broken until midnight.
 */
export function isDoneToday(tracker, t) {
  return tracker.goal !== 'atMost' && isMet(tracker, t);
}

/** First day a tracker counts from: its creation day or its earliest entry. */
export function trackerStart(tracker, totals) {
  let start = tracker.createdAt || todayKey();
  for (const key of totals.get(tracker.id)?.keys() || []) if (key < start) start = key;
  return start;
}

/**
 * Generic streak computation over days start..today.
 * metOn(key) -> bool for finished days; todayDone -> bool.
 * Current streak counts back from today if today is already done,
 * otherwise from yesterday (today isn't finished yet).
 */
function streakFrom(start, today, metOn, todayDone) {
  const end = todayDone ? today : addDays(today, -1);
  let current = 0;
  for (let k = end; k >= start && metOn(k); k = addDays(k, -1)) current++;

  let best = 0;
  let run = 0;
  for (let k = start; k <= end; k = addDays(k, 1)) {
    run = metOn(k) ? run + 1 : 0;
    if (run > best) best = run;
  }
  return { current, best: Math.max(best, current), todayDone };
}

export function trackerStreak(tracker, totals, today = todayKey()) {
  const start = trackerStart(tracker, totals);
  const metOn = (k) => isMet(tracker, dayTotal(totals, tracker.id, k));
  const todayDone = isDoneToday(tracker, dayTotal(totals, tracker.id, today));
  return streakFrom(start, today, metOn, todayDone);
}

/**
 * Overall streak: a day counts when every tracker that existed on that day met
 * its target. Today counts only once every tracker is settled as done.
 */
export function overallStreak(trackers, totals, today = todayKey()) {
  if (!trackers.length) return { current: 0, best: 0, todayDone: false };
  const starts = new Map(trackers.map((t) => [t.id, trackerStart(t, totals)]));
  const start = [...starts.values()].reduce((a, b) => (a < b ? a : b));
  const metOn = (k) => {
    const active = trackers.filter((t) => starts.get(t.id) <= k);
    return active.length > 0 && active.every((t) => isMet(t, dayTotal(totals, t.id, k)));
  };
  const todayDone = trackers.every((t) => isDoneToday(t, dayTotal(totals, t.id, today)));
  return streakFrom(start, today, metOn, todayDone);
}

/* ---------- Tasks ---------- */

/** Days until a task's deadline (negative when overdue). */
export function daysUntil(task, today = todayKey()) {
  return daysBetween(today, task.deadline);
}

export function sortTasks(a, b) {
  return (a.deadline + (a.time || '99:99')).localeCompare(b.deadline + (b.time || '99:99'));
}

/* ---------- .ics export ---------- */

function icsEscape(s) {
  return String(s || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** Fold a content line to 75 octets per RFC 5545, never splitting a character. */
function fold(line) {
  const enc = new TextEncoder();
  const parts = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    const limit = parts.length ? 74 : 75; // continuation lines start with a space
    if (bytes + b > limit) {
      parts.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += b;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}

function utcStamp(d = new Date()) {
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

const compact = (key) => key.replace(/-/g, '');

/**
 * Build an .ics calendar with one event on the task's deadline and a
 * reminder 3 days before it. Without a time it is an all-day event; with a
 * time it is a 1-hour event in the device's local time zone (floating time).
 */
export function taskToICS(task) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Target//Tasks//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${task.id}@target-pwa`,
    `DTSTAMP:${utcStamp()}`,
  ];
  if (task.time) {
    const [h, m] = task.time.split(':').map(Number);
    const start = fromKey(task.deadline);
    start.setHours(h, m, 0, 0);
    const end = new Date(start.getTime() + 60 * 60 * 1000);
    const local = (d) => `${compact(toKey(d))}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
    lines.push(`DTSTART:${local(start)}`, `DTEND:${local(end)}`);
  } else {
    lines.push(
      `DTSTART;VALUE=DATE:${compact(task.deadline)}`,
      `DTEND;VALUE=DATE:${compact(addDays(task.deadline, 1))}`,
      'TRANSP:TRANSPARENT',
    );
  }
  lines.push(`SUMMARY:${icsEscape(`Due: ${task.title}`)}`);
  if (task.notes) lines.push(`DESCRIPTION:${icsEscape(task.notes)}`);
  lines.push(
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsEscape(`${task.title} is due in 3 days`)}`,
    'TRIGGER:-P3D',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  );
  return lines.map(fold).join('\r\n') + '\r\n';
}

/* ---------- Import validation ---------- */

const str = (v, max = 500) => (typeof v === 'string' ? v.slice(0, max) : '');
const COLOR_RE = /^#[0-9a-f]{6}$/i;

/**
 * Validate and normalise an imported backup. Accepts the export envelope
 * ({app, version, data}) or a bare {trackers, entries, tasks}.
 * Throws with a readable message when the file isn't a Target backup.
 */
export function normaliseImport(raw) {
  const data = raw && typeof raw === 'object' && raw.data ? raw.data : raw;
  if (!data || typeof data !== 'object' || !Array.isArray(data.trackers)) {
    throw new Error("This file doesn't look like a Target backup.");
  }
  const trackers = data.trackers
    .filter((t) => t && t.id && t.name)
    .map((t, i) => ({
      id: String(t.id),
      name: str(t.name, 60),
      unit: str(t.unit, 20),
      target: Math.max(0, parseNumber(t.target) || 0),
      goal: t.goal === 'atMost' ? 'atMost' : 'atLeast',
      icon: str(t.icon, 16) || '🎯',
      color: COLOR_RE.test(t.color) ? t.color : '#ff5a4e',
      createdAt: isValidKey(t.createdAt) ? t.createdAt : todayKey(),
      order: Number.isFinite(t.order) ? t.order : i,
    }));
  const ids = new Set(trackers.map((t) => t.id));
  const entries = (Array.isArray(data.entries) ? data.entries : [])
    .filter((e) => e && ids.has(String(e.trackerId)) && isValidKey(e.date) && Number.isFinite(parseNumber(e.value)))
    .map((e) => ({
      id: String(e.id || uid()),
      trackerId: String(e.trackerId),
      date: e.date,
      value: parseNumber(e.value),
      at: str(e.at, 40),
    }));
  const tasks = (Array.isArray(data.tasks) ? data.tasks : [])
    .filter((t) => t && t.title && isValidKey(t.deadline))
    .map((t) => ({
      id: String(t.id || uid()),
      title: str(t.title, 200),
      notes: str(t.notes, 5000),
      deadline: t.deadline,
      time: /^\d{2}:\d{2}$/.test(t.time) ? t.time : '',
      done: !!t.done,
      createdAt: str(t.createdAt, 40),
    }));
  return { trackers, entries, tasks };
}
