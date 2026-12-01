/* Taaklaro — SMART goals that sync to Google Tasks or Microsoft To Do.
   Pure client-side app: data lives in this browser (localStorage); sync talks
   directly to Google / Microsoft Graph with the signed-in user's token. */
'use strict';
{
/* ================= basics ================= */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};
const DAY = 864e5;
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parseDay = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
const todayD = () => parseDay(ymd(new Date()));
const addDays = (n, from = new Date()) => { const x = new Date(from); x.setDate(x.getDate() + n); return x; };
const fmtDate = s => s ? parseDay(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const fmtShort = s => s ? parseDay(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '';
const fmt = n => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const num = v => v !== '' && v !== null && v !== undefined && isFinite(+v);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
// OAuth redirect: the folder the app is served from, e.g. https://you.github.io/taaklaro/
const REDIRECT = location.origin + location.pathname.replace(/index\.html$/, '');
const PNAME = { google: 'Google Tasks', microsoft: 'Microsoft To Do' };

/* ================= state ================= */
let cfg = Object.assign({ provider: 'none', googleId: '', msId: '', listName: 'Taaklaro goals', lists: {}, pendingDeletes: [], lastSync: null, view: 'overview', }, LS.get('tk.cfg', {}));
if (!cfg.since) cfg.since = ymd(new Date()); // missed check-ins are only counted from the first day the app was used
let goals = LS.get('tk.goals', null);
if (!Array.isArray(goals)) goals = sampleGoals();
goals.forEach(g => { if (!g.startDate) g.startDate = ymd(new Date(g.created || Date.now())); });
const save = () => { LS.set('tk.goals', goals); LS.set('tk.cfg', cfg); };

function sampleGoals() {
  const d = n => ymd(addDays(n));
  const m = (text, due, done = false) => ({ id: uid(), text, due, done, r: {} });
  return [
    { id: uid(), example: true, title: 'Run a half marathon', specific: 'Run 3 times a week (two short runs, one long Sunday run) and finish a 21.1 km race without walking.', metric: 'Longest continuous run', start: 5, target: 21.1, unit: 'km', current: 10, achievable: 'I already run 5 km comfortably and have a 16-week beginner plan that fits my evenings.', relevant: 'I want more energy and a fitness goal I can share with friends who run.', conf: 7, freq: 'weekly', startDate: d(-45), due: d(100), created: +addDays(-45),
      milestones: [m('Sign up for a race', d(-30), true), m('Run 10 km without stopping', d(-5), true), m('Run 16 km', d(40)), m('Taper week', d(93))], log: [{ d: d(-30), v: 7 }, { d: d(-6), v: 10 }], done: false, r: {} },
    { id: uid(), example: true, title: 'Save for a holiday', specific: 'Move $150 into a separate savings account every payday for a trip to Japan.', metric: 'Holiday savings', start: 0, target: 4000, unit: '$', current: 900, achievable: 'After rent and bills I have about $400 spare per fortnight.', relevant: 'A big trip next year has been on my list for ages.', conf: 8, freq: 'fortnightly', startDate: d(-120), due: d(200), created: +addDays(-120),
      milestones: [m('Open savings account', d(-110), true), m('Reach $2,000', d(60)), m('Book flights', d(120))], log: [{ d: d(-60), v: 500 }, { d: d(-25), v: 900 }], done: false, r: {} },
    { id: uid(), example: true, title: 'Read 12 books', specific: 'Read 20 pages every night before bed, alternating fiction and non-fiction.', metric: 'Books finished', start: 0, target: 12, unit: 'books', current: 0, achievable: '20 pages takes me about 25 minutes.', relevant: 'Less screen time in the evenings.', conf: 6, freq: 'daily', startDate: d(-20), due: d(300), created: +addDays(-20),
      milestones: [m('Finish book 3', d(60)), m('Finish book 6', d(150))], log: [], done: false, r: {} }
  ];
}

const toastEl = $('#toast'); let tt;
function toast(msg) { toastEl.textContent = msg; toastEl.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => toastEl.classList.remove('on'), 3800); }

/* ================= SMART + progress logic ================= */
function checks(g) {
  return {
    S: (g.title || '').trim().length >= 4 && (g.specific || '').trim().length >= 15,
    M: num(g.target) && num(g.start) && +g.target !== +g.start && ((g.unit || '') + (g.metric || '')).trim().length > 0 && !!(g.startDate || g.created),
    A: (g.achievable || '').trim().length >= 15,
    R: (g.relevant || '').trim().length >= 15,
    T: !!g.due
  };
}
const TIPS = { S: 'Say exactly what you will do, how often, and when.', M: 'Set a number to hit, with a unit.', A: 'Note what makes this realistic for you.', R: 'Say why this matters to you now.', T: 'Pick a deadline.' };
const pct = g => { const s = +g.start || 0, t = +g.target, c = +g.current || 0; if (!num(t) || t === s) return g.done ? 1 : 0; return Math.max(0, Math.min(1, (c - s) / (t - s))); };
const endOf = g => parseDay(g.due).getTime() + DAY;
// When measurement starts (Measurable step). Older goals fall back to when they were created.
const startT = g => g.startDate ? parseDay(g.startDate).getTime() : (g.created || Date.now());
const elapsed = g => { const a = startT(g), b = endOf(g); return Math.max(0, Math.min(1, (Date.now() - a) / ((b - a) || 1))); };

/* ---------- check-in schedule (set per goal) ---------- */
const FREQ = { daily: { n: 1, label: 'Daily', unit: 'day', adj: 'daily' }, weekly: { n: 7, label: 'Weekly', unit: 'week', adj: 'weekly' }, fortnightly: { n: 14, label: 'Fortnightly', unit: 'fortnight', adj: 'fortnightly' }, monthly: { n: 0, label: 'Monthly', unit: 'month', adj: 'monthly' } };
const freqOf = g => FREQ[g.freq] ? g.freq : 'weekly';
const dayStr = n => ymd(addDays(n));
const maxDay = (...ds) => ds.filter(Boolean).sort().pop();
// Periods are counted from the goal's start date: day 1–7 is week 1, and so on (months follow the start day).
function periodIdx(g, d) {
  const s = parseDay(g.startDate || ymd(new Date(g.created || Date.now()))), x = parseDay(d), f = FREQ[freqOf(g)];
  if (f.n) return Math.floor(Math.round((x - s) / DAY) / f.n);
  return (x.getFullYear() - s.getFullYear()) * 12 + x.getMonth() - s.getMonth() - (x.getDate() < s.getDate() ? 1 : 0);
}
function periodRange(g, i) {
  const s = parseDay(g.startDate || ymd(new Date(g.created || Date.now()))), f = FREQ[freqOf(g)];
  if (f.n) { const a = addDays(i * f.n, s); return [ymd(a), ymd(addDays(f.n - 1, a))]; }
  const a = new Date(s.getFullYear(), s.getMonth() + i, s.getDate()), b = new Date(s.getFullYear(), s.getMonth() + i + 1, s.getDate() - 1);
  return [ymd(a), ymd(b)];
}
// Everything about a goal's check-ins: current period, whether it's done, the run of missed periods, recent history.
function cadence(g) {
  const t = ymd(new Date()), f = FREQ[freqOf(g)], from = maxDay(cfg.since, g.startDate, ymd(new Date(g.created || Date.now())));
  const logged = (g.log || []).map(l => l.d);
  const has = (r) => logged.some(d => d >= r[0] && d <= r[1]);
  const cur = periodIdx(g, t), curR = periodRange(g, cur), started = t >= (g.startDate || t);
  const state = i => { const r = periodRange(g, i); if (r[1] < from) return 'pre'; if (has(r)) return 'done'; return i === cur ? 'now' : 'miss'; };
  let missed = 0; for (let i = cur - 1; i >= 0 && i > cur - 120; i--) { const s = state(i); if (s !== 'miss') break; missed++; }
  let streak = 0; for (let i = has(curR) ? cur : cur - 1; i >= 0 && i > cur - 400; i--) { if (state(i) !== 'done') break; streak++; }
  const doneNow = has(curR), daysLeft = Math.round((parseDay(curR[1]) - parseDay(t)) / DAY);
  const hist = []; for (let i = Math.max(0, cur - 7); i <= cur; i++) hist.push({ i, r: periodRange(g, i), s: state(i) });
  const dueText = !started ? `Starts ${fmtShort(g.startDate)}` : doneNow ? `Checked in this ${f.unit} ✓` : daysLeft <= 0 ? 'Check-in due today' : `Check-in due by ${parseDay(curR[1]).toLocaleDateString(undefined, daysLeft < 7 ? { weekday: 'short' } : { day: 'numeric', month: 'short' })}`;
  return { f, cur, curR, doneNow, due: started && !g.done && !doneNow, missed: g.done || !started || doneNow ? 0 : missed /* catching up this period clears the alert; the × stays in the history */, streak, hist, dueText, daysLeft };
}
const missedText = c => c.missed === 1 ? (c.f.n === 1 ? 'Missed yesterday’s check-in' : `Missed last ${c.f.unit}’s check-in`) : `Missed ${c.missed} ${c.f.adj} check-ins in a row`;
function periodStrip(g, c, n = 8) {
  const h = c.hist.slice(-n);
  return `<div class="days sm" style="--n:${h.length}">${h.map(p => { const a = parseDay(p.r[0]);
    const top = c.f.n === 1 ? a.toLocaleDateString(undefined, { weekday: 'narrow' }) : c.f.n ? 'wk' : a.toLocaleDateString(undefined, { month: 'short' });
    const bot = c.f.n === 0 ? '' : a.getDate();
    return `<span class="day ${p.s}" title="${esc(fmtDate(p.r[0]))}${p.r[0] !== p.r[1] ? ' – ' + esc(fmtDate(p.r[1])) : ''}: ${{ done: 'checked in', miss: 'missed', now: 'current — not yet', pre: 'before tracking' }[p.s]}"><small>${esc(top)}</small><i>${p.s === 'miss' ? '×' : p.s === 'done' ? '✓' : ''}</i><small>${bot}</small></span>`; }).join('')}</div>`;
}

function status(g) {
  const t = todayD(), left = Math.round((parseDay(g.due) - t) / DAY), p = pct(g), e = elapsed(g);
  const lastLog = g.log?.length ? parseDay(g.log[g.log.length - 1].d) : new Date(Math.min(startT(g), Date.now()));
  const idle = Math.max(0, Math.floor((t - lastLog) / DAY));
  const late = (g.milestones || []).filter(m => !m.done && m.due && parseDay(m.due) < t);
  let col, label;
  if (g.done) { col = 'done'; label = 'Done'; }
  else if (left < 0) { col = 'over'; label = 'Overdue'; }
  else if (p + 0.08 < e) { col = 'risk'; label = 'Behind'; }
  else if (p === 0 || startT(g) > Date.now()) { col = 'ns'; label = startT(g) > Date.now() ? 'Starts ' + fmtShort(g.startDate) : 'Not started'; }
  else { col = 'on'; label = 'On track'; }
  const why = [];
  if (!g.done) {
    if (left < 0) why.push(`${plural(-left, 'day')} past the deadline`);
    else if (col === 'risk') why.push(`${Math.round(p * 100)}% done, but ${Math.round(e * 100)}% of the time has gone`);
    const cc = cadence(g);
    if (cc.missed) why.push(missedText(cc));
    if (g.flag) why.push(`At your last check-in you said it’s ${[g.flag.rel !== 'yes' ? (g.flag.rel === 'no' ? 'no longer relevant' : 'maybe not relevant') : '', g.flag.ach !== 'yes' ? (g.flag.ach === 'no' ? 'no longer achievable' : 'in need of adjusting') : ''].filter(Boolean).join(' and ')} — review it`);
    if (late.length) why.push(`${plural(late.length, 'milestone')} overdue: ${late.map(m => m.text).join(', ')}`);
  }
  return { col, label, p, e, left, idle, why };
}
const dueText = g => { const s = status(g); if (g.done) return `Completed`; return s.left < 0 ? `${plural(-s.left, 'day')} overdue` : s.left === 0 ? 'Due today' : `${plural(s.left, 'day')} left`; };

function ring(g, s) {
  const C = 2 * Math.PI * 18, a = s.e * 2 * Math.PI, px = 22 + 18 * Math.sin(a), py = 22 - 18 * Math.cos(a);
  return `<svg viewBox="0 0 44 44" class="c-${s.col}" aria-hidden="true"><circle cx="22" cy="22" r="18" fill="none" stroke="var(--track)" stroke-width="5"/>
  ${s.p > 0 ? `<circle cx="22" cy="22" r="18" fill="none" stroke="var(--c)" stroke-width="5" stroke-linecap="round" stroke-dasharray="${(s.p * C).toFixed(2)} ${C.toFixed(2)}" transform="rotate(-90 22 22)"/>` : ''}
  ${g.done ? '' : `<circle cx="${px.toFixed(2)}" cy="${py.toFixed(2)}" r="2.6" fill="var(--bg)" stroke="var(--ink)" stroke-width="1.4"/>`}
  <text x="22" y="25.5" text-anchor="middle" font-family="Outfit,sans-serif" font-weight="700" font-size="10" fill="var(--ink)">${Math.round(s.p * 100)}%</text></svg>`;
}
const miniBar = (g, s) => `<div class="mb"><i style="width:${Math.round(s.p * 100)}%"></i>${g.done ? '' : `<s style="left:calc(${(s.e * 100).toFixed(1)}% - 1px)"></s>`}</div>`;

/* ================= views ================= */
function setView(v) { cfg.view = v; save(); render(); }
document.querySelector('.views').addEventListener('click', e => { const b = e.target.closest('[data-view]'); if (b) setView(b.dataset.view); });

function render() {
  document.querySelectorAll('.views [data-view]').forEach(b => b.setAttribute('aria-selected', b.dataset.view === cfg.view));
  const main = $('#main');
  if (!goals.length) {
    main.innerHTML = `<div class="welcome"><img src="icon-192.png" alt=""><h2>Welcome to Taaklaro</h2><p>Turn a wish into a SMART goal in a few steps — Specific, Measurable, Achievable, Relevant and Time-bound — then watch your progress here and in your task app.</p><button class="btn go" data-new>Start your first goal</button></div>`;
  } else main.innerHTML = cfg.view === 'board' ? board() : cfg.view === 'timeline' ? timeline() : overview();
  chip();
}

function overview() {
  const all = goals.map(g => ({ g, s: status(g) }));
  const act = all.filter(x => !x.g.done);
  const n = k => all.filter(x => x.s.col === k).length;
  const on = n('on'), risk = n('risk'), over = n('over'), ns = n('ns'), done = n('done');
  const avg = act.length ? Math.round(act.reduce((a, x) => a + x.s.p, 0) / act.length * 100) : 100;
  const attention = act.filter(x => x.s.why.length).sort((a, b) => (b.s.col === 'over') - (a.s.col === 'over') || b.s.why.length - a.s.why.length);
  const head = !act.length ? 'Every goal is complete' : risk + over === 0 ? (on ? `All ${plural(act.length, 'goal')} on track` : `${plural(act.length, 'goal')} ready to start`) : `${on} of ${plural(act.length, 'goal')} on track`;
  const lede = !act.length ? 'Set a new goal to keep the momentum going.' : attention.length ? `${plural(attention.length, 'goal')} need${attention.length === 1 ? 's' : ''} attention. Average progress across active goals is ${avg}%.` : `Average progress across active goals is ${avg}%. Keep logging progress to stay on pace.`;
  const lc = cfg.lastCheckin ? Math.floor((todayD() - parseDay(ymd(new Date(cfg.lastCheckin)))) / DAY) : null;
  return `<h2 class="find">${esc(head)}</h2><p class="lede">${esc(lede)}</p>
  ${act.length ? (() => { const cs = act.map(x => ({ g: x.g, c: cadence(x.g) })), due = cs.filter(x => x.c.due), late = cs.filter(x => x.c.missed);
    cs.sort((x, y) => (y.c.missed - x.c.missed) || (y.c.due - x.c.due) || (x.c.daysLeft - y.c.daysLeft));
    return `<section class="daily ${late.length ? 'late' : ''}"><div class="dh"><div><h3>${due.length ? `${plural(due.length, 'check-in')} due` : 'All check-ins done'}</h3><p class="hint">Each goal has its own check-in schedule.</p></div>
    ${due.length ? `<button class="btn go" data-checkin>Check in now</button>` : `<button class="btn" data-checkin="all">Check in anyway</button>`}</div>
    ${late.length ? `<p class="missed">${late.length === 1 ? `“${esc(late[0].g.title)}” has` : `${late.length} goals have`} missed check-ins. Catch up now to stay accountable.</p>` : ''}
    <ul class="cad">${cs.map(({ g, c }) => `<li data-open="${esc(g.id)}" class="${c.missed ? 'late' : ''}"><div class="ct"><b>${esc(g.title)}</b><span>${c.f.label}${c.streak > 1 ? ` · <span class="streak">${c.streak}-${c.f.unit} streak</span>` : ''} · ${c.missed ? `<b class="red">${esc(missedText(c))}</b>` : esc(c.dueText)}</span></div>${periodStrip(g, c, 6)}</li>`).join('')}</ul></section>`; })() : ''}
  <div class="stats">
    <div class="stat" style="--c:var(--orange)"><b>${avg}%</b><span>Average progress</span><div class="mb" style="margin-top:8px;--c:var(--blue)"><i style="width:${avg}%;background:var(--grad)"></i></div></div>
    <div class="stat c-on"><b>${on}</b><span>On track</span></div>
    <div class="stat c-risk"><b>${risk + over}</b><span>Behind or overdue</span></div>
    <div class="stat c-ns"><b>${ns}</b><span>Not started</span></div>
    <div class="stat c-done"><b>${done}</b><span>Completed</span></div>
  </div>
  <h3 class="sec">Needs attention <small>${attention.length ? '' : '· nothing right now'}</small></h3>
  ${attention.length ? `<ul class="att">${attention.map(({ g, s }) => `<li class="c-${s.col}" data-open="${esc(g.id)}"><span class="dot"></span><span class="t"><b>${esc(g.title)}</b><span>${esc(s.why.join(' · '))}</span></span><span class="pill">${s.label}</span></li>`).join('')}</ul>`
    : `<p class="ok">Nothing is slipping. Goals show up here when they fall behind pace, pass a deadline, or go 14 days without an update.</p>`}
  <h3 class="sec">All goals <small>· ring = progress, dot = where you should be today</small></h3>
  <div class="rings">${all.sort((a, b) => a.g.done - b.g.done || (a.g.due < b.g.due ? -1 : 1)).map(({ g, s }) => `<button class="gc" data-open="${esc(g.id)}">${ring(g, s)}<span class="t">${esc(g.title)}</span><span class="pill c-${s.col}">${s.label}</span><span class="m">${esc(dueText(g))}</span></button>`).join('')}</div>`;
}

function board() {
  const cols = [['ns', 'Not started'], ['on', 'On track'], ['risk', 'At risk'], ['done', 'Done']];
  const all = goals.map(g => ({ g, s: status(g) })).sort((a, b) => a.g.due < b.g.due ? -1 : 1);
  return `<div class="vh"><p class="hint">Goals move between columns automatically as you log progress. ${innerWidth < 860 ? 'Swipe sideways for more columns.' : ''}</p>${goals.some(g => !g.done) ? (goals.some(g => !g.done && cadence(g).due) ? '<button class="btn sm go" data-checkin>Check in</button>' : '<button class="btn sm" data-checkin="all">Check in</button>') : ''}</div><div class="board">${cols.map(([k, t]) => {
    const items = all.filter(x => k === 'risk' ? (x.s.col === 'risk' || x.s.col === 'over') : x.s.col === k);
    return `<section class="col c-${k}"><h3>${t}<span>${items.length}</span></h3>${items.length ? items.map(({ g, s }) => {
      const ms = g.milestones || [];
      return `<button class="kc c-${s.col}" data-open="${esc(g.id)}"><b>${esc(g.title)}</b>${miniBar(g, s)}<div class="m"><span>${fmt(g.current)} / ${fmt(g.target)} ${esc(g.unit)}</span><span>${Math.round(s.p * 100)}%</span></div><div class="m"><span>${esc(dueText(g))}</span>${ms.length ? `<span>◆ ${ms.filter(m => m.done).length}/${ms.length}</span>` : ''}</div>${s.why.length ? `<div class="w">${esc(s.why[0])}</div>` : ''}</button>`;
    }).join('') : `<p class="colempty">${k === 'risk' ? 'Nothing at risk' : 'Empty'}</p>`}</section>`;
  }).join('')}</div>`;
}

function timeline() {
  const gs = [...goals].sort((a, b) => a.done - b.done || (a.due < b.due ? -1 : 1));
  const t0 = Math.min(...gs.map(startT), Date.now()) - 10 * DAY;
  const t1 = Math.max(...gs.map(endOf), Date.now()) + 14 * DAY;
  const X = t => Math.max(0, Math.min(100, (t - t0) / (t1 - t0) * 100));
  const ticks = []; const d = new Date(t0); d.setDate(1); d.setMonth(d.getMonth() + 1); d.setHours(0, 0, 0, 0);
  const spanMonths = (t1 - t0) / (30 * DAY), step = spanMonths > 18 ? 3 : spanMonths > 9 ? 2 : 1;
  let first = true;
  while (d.getTime() < t1) { ticks.push({ x: X(d.getTime()), l: d.toLocaleDateString(undefined, { month: 'short', ...(d.getMonth() === 0 || first ? { year: '2-digit' } : {}) }) }); first = false; d.setMonth(d.getMonth() + step); }
  const now = X(Date.now()), today = todayD();
  const lines = ticks.map(t => `<span class="mo" style="left:${t.x}%"></span>`).join('');
  return `<div class="vh"><p class="hint">Each bar runs from the goal’s start date to its deadline. The fill is your progress; the dark tick is where you should be today; ◆ are milestones.</p>${goals.some(g => !g.done) ? (goals.some(g => !g.done && cadence(g).due) ? '<button class="btn sm go" data-checkin>Check in</button>' : '<button class="btn sm" data-checkin="all">Check in</button>') : ''}</div>
  <div class="gantt"><div class="gin">
  <div class="grow head"><div class="gn"><span>Goal</span></div><div class="gt">${ticks.map(t => `<span class="mo" style="left:${t.x}%">${esc(t.l)}</span>`).join('')}<span class="today" style="left:${now}%"><span>Today</span></span></div></div>
  ${gs.map(g => {
    const s = status(g), a = X(startT(g)), b = X(endOf(g)), w = Math.max(1, b - a);
    const dms = (g.milestones || []).filter(m => m.due).map(m => `<span class="dm ${m.done ? 'd' : parseDay(m.due) < today ? 'late' : ''}" style="left:${X(parseDay(m.due).getTime() + DAY / 2)}%" title="${esc(m.text)} — ${esc(fmtDate(m.due))}"></span>`).join('');
    return `<div class="grow c-${s.col}" data-open="${esc(g.id)}" role="button" tabindex="0" aria-label="${esc(g.title)}: ${Math.round(s.p * 100)}% done, ${esc(s.label)}"><div class="gn"><b>${esc(g.title)}</b><span>${Math.round(s.p * 100)}% · ${s.label}</span></div>
    <div class="gt">${lines}<span class="today" style="left:${now}%"></span><div class="gb" style="left:${a}%;width:${w}%"><i style="width:${Math.round(s.p * 100)}%"></i>${g.done ? '' : `<em style="left:calc(${(s.e * 100).toFixed(1)}% - 1px)"></em>`}</div>${dms}</div></div>`;
  }).join('')}
  </div></div>
  <div class="glegend"><span><i class="sw c-on"></i>On track</span><span><i class="sw c-risk"></i>Behind</span><span><i class="sw c-over"></i>Overdue</span><span><i class="sw c-ns"></i>Not started</span><span><i class="sw c-done"></i>Done</span><span><i class="sw" style="--c:var(--red);width:2px"></i>Today</span></div>`;
}

function chip() {
  const p = cfg.provider, el = $('#chip');
  if (p === 'none') { el.textContent = 'Not syncing'; return; }
  if (!cfg.lastSync) { el.textContent = PNAME[p]; return; }
  const m = Math.round((Date.now() - cfg.lastSync) / 6e4);
  el.textContent = `${PNAME[p]} · synced ${m < 1 ? 'just now' : m < 60 ? m + ' min ago' : new Date(cfg.lastSync).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`;
}

/* global clicks: open goal, new goal */
document.addEventListener('click', e => {
  if (e.target.closest('#sheet')) return;
  const n = e.target.closest('[data-new]'); if (n) { wizard(null); return; }
  const ck = e.target.closest('[data-checkin]'); if (ck) { checkin(ck.dataset.checkin === 'all'); return; }
  const o = e.target.closest('[data-open]'); if (o) detail(o.dataset.open);
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !modal.hidden) closeSheet();
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.grow[data-open]')) { e.preventDefault(); detail(e.target.dataset.open); }
});

let st;
function change() { save(); render(); if (cfg.provider !== 'none') { clearTimeout(st); st = setTimeout(() => sync({ silent: true }), 1200); } }

/* ================= sheet ================= */
const modal = $('#modal'), sheet = $('#sheet');
function openSheet(html) {
  sheet.onclick = sheet.oninput = sheet.onchange = sheet.onsubmit = null;
  sheet.innerHTML = html; modal.hidden = false; document.body.classList.add('lock'); sheet.scrollTop = 0;
}
function closeSheet() { modal.hidden = true; sheet.innerHTML = ''; document.body.classList.remove('lock'); }
modal.addEventListener('click', e => { if (e.target === modal || e.target.closest('[data-act=close]')) closeSheet(); });

/* ================= goal detail ================= */
let confirmDel = false;
function detail(id, keepScroll) {
  const g = goals.find(x => x.id === id); if (!g) return;
  const s = status(g), ms = g.milestones || [], today = todayD(), y = sheet.scrollTop;
  const html = `<div class="sh-head"><h2>${esc(g.title)}</h2><button type="button" class="x" data-act="close" aria-label="Close">×</button></div>
  <div class="dtop c-${s.col}"><span class="big">${Math.round(s.p * 100)}%</span><div><div><span class="pill">${s.label}</span></div><div class="sub">${fmt(g.current)} of ${fmt(g.target)} ${esc(g.unit)} · ${esc(dueText(g))} · due ${esc(fmtDate(g.due))}</div></div></div>
  ${s.why.length ? `<ul class="why">${s.why.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
  <div class="fig">${chart(g)}</div><div class="figl"><span>${esc(fmtShort(ymd(new Date(startT(g)))))}</span><span><b style="color:var(--blue)">━</b> Your progress &nbsp; <b style="color:var(--mut)">┅</b> Ideal pace</span><span>${esc(fmtShort(g.due))}</span></div>
  ${g.done ? '' : (() => { const c = cadence(g); return `<h3 class="sec" style="margin-top:20px">Check-ins <small>· ${c.f.label.toLowerCase()} · ${c.missed ? `<b class="red">${esc(missedText(c))}</b>` : esc(c.dueText)}</small></h3>${periodStrip(g, c, 8)}`; })()}
  ${(g.log || []).some(l => l.n) ? `<h3 class="sec" style="margin-top:20px">Check-in notes</h3><ul class="notes">${(g.log || []).filter(l => l.n).slice(-4).reverse().map(l => `<li><b>${esc(fmtShort(l.d))} · ${fmt(l.v)} ${esc(g.unit)}</b>${esc(l.n)}</li>`).join('')}</ul>` : ''}
  ${g.done ? '' : `<div class="upd"><label for="upd" style="margin:0">Now at</label><input id="upd" type="number" step="any" inputmode="decimal" value="${esc(g.current)}"><span>${esc(g.unit)}</span><button class="btn blue" data-d="log">Log progress</button></div>`}
  ${ms.length ? `<h3 class="sec" style="margin-top:22px">Milestones</h3><ul class="ms">${ms.map(m => `<li><label><input type="checkbox" data-mid="${esc(m.id)}" ${m.done ? 'checked' : ''}><span class="${m.done ? 'dn' : ''}">${esc(m.text)}</span>${m.due ? `<small class="${!m.done && parseDay(m.due) < today ? 'late' : ''}">${esc(fmtShort(m.due))}</small>` : ''}</label></li>`).join('')}</ul>` : ''}
  <h3 class="sec" style="margin-top:22px">The SMART plan</h3>
  <div class="rv">${smartRows(g, false)}</div>
  ${g.example ? '<p class="hint">This is an example goal — edit it or delete it.</p>' : ''}
  ${confirmDel ? `<div class="box">Delete “${esc(g.title)}”?${Object.keys(g.r || {}).length ? ' It will also be removed from your synced task list.' : ''}<div class="acts" style="margin-top:10px"><button class="btn" data-d="nodel">Keep it</button><button class="btn go" data-d="del">Delete</button></div></div>`
    : `<div class="acts"><button class="btn" data-d="edit">Edit with wizard</button><button class="btn" data-d="done">${g.done ? 'Reopen goal' : 'Mark complete'}</button><button class="btn danger" data-d="askdel">Delete</button></div>`}`;
  openSheet(html); if (keepScroll) sheet.scrollTop = y;
  sheet.onclick = e => {
    const b = e.target.closest('[data-d]'); if (!b) return; const a = b.dataset.d;
    if (a === 'log') {
      const v = $('#upd').value; if (!num(v)) { toast('Enter a number'); return; }
      g.current = +v; g.log = g.log || []; const t = ymd(new Date());
      if (g.log.length && g.log[g.log.length - 1].d === t) g.log[g.log.length - 1].v = +v; else g.log.push({ d: t, v: +v });
      if (g.log.length > 120) g.log.shift();
      toast(pct(g) >= 1 ? 'Target reached! Mark it complete when you’re ready.' : 'Progress logged'); change(); detail(id, true);
    }
    if (a === 'edit') { confirmDel = false; wizard(g, STEPS.length - 1); }
    if (a === 'done') { g.done = !g.done; if (g.done) toast('Goal completed — nice work!'); change(); detail(id, true); }
    if (a === 'askdel') { confirmDel = true; detail(id, true); }
    if (a === 'nodel') { confirmDel = false; detail(id, true); }
    if (a === 'del') {
      for (const [p, r] of Object.entries(g.r || {})) if (r?.id) cfg.pendingDeletes.push({ p, L: r.L, id: r.id });
      goals = goals.filter(x => x !== g); confirmDel = false; closeSheet(); change(); toast('Goal deleted');
    }
  };
  sheet.onchange = e => {
    if (!e.target.dataset.mid) return; const m = ms.find(x => x.id === e.target.dataset.mid); if (!m) return;
    m.done = e.target.checked; change(); detail(id, true);
  };
}
function smartRows(g, editable) {
  const c = checks(g);
  const row = (k, i, body) => `<div><span class="L ${c[k] ? 'on' : ''}">${k}</span><p>${body}${!c[k] ? `<small>${esc(TIPS[k])}</small>` : ''}</p>${editable ? `<button class="btn sm" data-w="go" data-i="${i}">Edit</button>` : '<span></span>'}</div>`;
  const ms = g.milestones || [];
  return row('S', 1, `<b>${esc(g.title) || '—'}</b><br>${esc(g.specific) || '—'}`)
    + row('M', 2, `${esc(g.metric) || 'Measure'}: ${fmt(g.start)} → <b>${fmt(g.target)} ${esc(g.unit)}</b>${g.startDate ? `<br><span class="hint">Measuring from ${esc(fmtDate(g.startDate))}</span>` : ''}`)
    + row('A', 3, `${esc(g.achievable) || '—'}${g.conf ? ` <span class="hint">(confidence ${g.conf}/10)</span>` : ''}`)
    + row('R', 4, esc(g.relevant) || '—')
    + row('T', 5, `By <b>${esc(fmtDate(g.due)) || '—'}</b> · check in ${FREQ[freqOf(g)].adj}${ms.length ? `<br>${ms.map(m => `◆ ${esc(m.text)}${m.due ? ` (${esc(fmtShort(m.due))})` : ''}`).join('<br>')}` : ''}`);
}
function chart(g) {
  const a = startT(g), b = endOf(g);
  const pts = [{ t: a, v: +g.start || 0 }, ...(g.log || []).map(l => ({ t: parseDay(l.d).getTime() + DAY / 2, v: l.v }))];
  if (!(g.log || []).length || +g.current !== pts[pts.length - 1].v) pts.push({ t: Math.min(Date.now(), b), v: +g.current || 0 });
  const vals = [...pts.map(p => p.v), +g.start || 0, +g.target];
  let lo = Math.min(...vals), hi = Math.max(...vals); if (hi === lo) hi = lo + 1;
  const X = t => ((Math.max(a, Math.min(b, t)) - a) / (b - a) * 100).toFixed(2), Y = v => (40 - (v - lo) / (hi - lo) * 40).toFixed(2);
  const now = X(Date.now());
  return `<svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label="Progress over time compared with the ideal pace">
  <line x1="${now}" x2="${now}" y1="0" y2="40" stroke="var(--red)" stroke-width="1.5" vector-effect="non-scaling-stroke" opacity=".6"/>
  <line x1="0" y1="${Y(+g.start || 0)}" x2="100" y2="${Y(+g.target)}" stroke="var(--mut)" stroke-width="2" stroke-dasharray="5 5" vector-effect="non-scaling-stroke"/>
  <polyline fill="none" stroke="var(--blue)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" points="${pts.map(p => `${X(p.t)},${Y(p.v)}`).join(' ')}"/></svg>`;
}

/* ================= wizard ================= */
const STEPS = ['goal', 'S', 'M', 'A', 'R', 'T', 'review'];
const SLABEL = { goal: 'Goal', S: 'Specific', M: 'Measurable', A: 'Achievable', R: 'Relevant', T: 'Time-bound', review: 'Review' };
let wz = null;
function wizard(g, step) {
  const blank = { id: uid(), title: '', specific: '', metric: '', startDate: ymd(new Date()), freq: 'weekly', start: 0, target: '', unit: '', current: 0, achievable: '', relevant: '', conf: 7, due: '', milestones: [], log: [], done: false, created: Date.now(), r: {} };
  const d = g ? JSON.parse(JSON.stringify(g)) : blank;
  wz = { orig: g || null, d, step: step ?? 0, max: g ? STEPS.length - 1 : 0, nudged: {} };
  openSheet(`<div class="sh-head"><h2 id="wzT">${g ? 'Edit goal' : 'New SMART goal'}</h2><button type="button" class="x" data-act="close" aria-label="Close">×</button></div>
  <ol class="stepper" id="wzS"></ol><div class="wzb" id="wzB"></div>
  <div class="wzf"><button type="button" class="btn" data-w="back" id="wzBack">Back</button><span class="err" id="wzE"></span><button type="button" class="btn go" data-w="next" id="wzNext">Next</button></div>`);
  sheet.onclick = wzClick; sheet.oninput = wzInput; sheet.onchange = wzInput;
  sheet.onsubmit = e => e.preventDefault();
  drawStep();
}
function drawStep(focus = true) {
  const k = STEPS[wz.step], d = wz.d, c = checks(d);
  $('#wzS').innerHTML = STEPS.map((s, i) => `<li class="${i < wz.step ? 'past' : ''} ${i === wz.step ? 'cur' : ''} ${c[s] ? 'tick' : ''}"><button type="button" data-w="go" data-i="${i}" ${i > wz.max ? 'disabled' : ''} aria-label="${SLABEL[s]}" title="${SLABEL[s]}" ${i === wz.step ? 'aria-current="step"' : ''}>${s === 'goal' ? '◎' : s === 'review' ? '✓' : s}</button></li>`).join('');
  $('#wzE').textContent = '';
  $('#wzBack').style.visibility = wz.step ? 'visible' : 'hidden';
  $('#wzNext').textContent = k === 'review' ? (wz.orig ? 'Save changes' : 'Save goal') : 'Next';
  const kick = `<p class="kick">Step ${wz.step + 1} of ${STEPS.length} · ${SLABEL[k]}</p>`;
  const B = {
    goal: () => `${kick}<h3 class="q">What do you want to achieve?</h3><p class="help">Give it a short name. You’ll sharpen it into a SMART goal over the next steps.</p>
      <label for="w-title">Goal name</label><input id="w-title" data-f="title" maxlength="100" placeholder="e.g. Run a half marathon" value="${esc(d.title)}">
      <div class="chips">${['Run a half marathon', 'Save $5,000', 'Read 12 books', 'Learn conversational Spanish', 'Get a promotion', 'Drink 2 L of water daily'].map(t => `<button type="button" class="chipb" data-w="idea">${esc(t)}</button>`).join('')}</div>`,
    S: () => `${kick}<h3 class="q">Make it specific</h3><p class="help">Describe exactly what you’ll do. A vague goal (“get fit”) is hard to act on; a specific one tells you what to do this week.</p>
      <label for="w-spec">What exactly will you do?</label><textarea id="w-spec" data-f="specific" rows="4" placeholder="Run 3 times a week — two 5 km runs and a long Sunday run — and finish a 21.1 km race without walking.">${esc(d.specific)}</textarea>
      <div class="prompts"><b>Try answering:</b><ul><li>What will I actually do?</li><li>How often, and when or where?</li><li>Who else is involved, if anyone?</li></ul></div>`,
    M: () => `${kick}<h3 class="q">How will you measure it?</h3><p class="help">Pick one number that shows progress. You’ll update it as you go, and Taaklaro uses it to tell you whether you’re on pace.</p>
      <label for="w-metric">What are you measuring?</label><input id="w-metric" data-f="metric" maxlength="60" placeholder="e.g. Longest continuous run" value="${esc(d.metric)}">
      <div class="grid3"><div><label for="w-start">Starting at</label><input id="w-start" data-f="start" type="number" step="any" inputmode="decimal" value="${esc(d.start)}"></div>
      <div><label for="w-target">Target</label><input id="w-target" data-f="target" type="number" step="any" inputmode="decimal" placeholder="21.1" value="${esc(d.target)}"></div>
      <div><label for="w-unit">Unit</label><input id="w-unit" data-f="unit" maxlength="20" placeholder="km" value="${esc(d.unit)}"></div></div>
      <div class="grid2"><div><label for="w-sd">Start date</label><input id="w-sd" data-f="startDate" type="date" value="${esc(d.startDate || '')}"></div>
      <div><label for="w-cur">Where are you now?</label><input id="w-cur" data-f="current" type="number" step="any" inputmode="decimal" value="${esc(d.current)}"></div></div>
      <p class="hint" style="margin:6px 0 0">The start date is when you began (or will begin) measuring. Your pace and timeline are counted from here.</p>
      <div class="preview" id="wPrev"></div>`,
    A: () => `${kick}<h3 class="q">Is it achievable?</h3><p class="help">A good goal stretches you without breaking you. Note what you have going for you — time, skills, money, support.</p>
      <label for="w-ach">Why is this realistic?</label><textarea id="w-ach" data-f="achievable" rows="3" placeholder="I already run 5 km and have a 16-week plan that fits my evenings.">${esc(d.achievable)}</textarea>
      <label for="w-conf">How confident are you that you’ll hit it?</label><div class="conf"><input id="w-conf" data-f="conf" type="range" min="1" max="10" value="${esc(d.conf || 7)}"><output id="wConfO">${esc(d.conf || 7)}</output></div><p class="help" id="wConfT"></p>`,
    R: () => `${kick}<h3 class="q">Why does it matter?</h3><p class="help">Goals tied to something you care about survive the tough weeks. This note goes into your task app so you see it every time.</p>
      <label for="w-rel">Why this, and why now?</label><textarea id="w-rel" data-f="relevant" rows="4" placeholder="I want more energy for my kids and to prove to myself I can stick at something hard.">${esc(d.relevant)}</textarea>
      <div class="prompts"><b>Ask yourself:</b><ul><li>What changes in my life when I achieve this?</li><li>Does it fit my bigger priorities this year?</li><li>Why is now the right time?</li></ul></div>`,
    T: () => `${kick}<h3 class="q">When will you get there?</h3><p class="help">Set a deadline, then break the journey into milestones. Milestones become subtasks in your task app and diamonds on the timeline.</p>
      <label for="w-due">Deadline</label><input id="w-due" data-f="due" type="date" min="${esc(d.startDate || '')}" value="${esc(d.due)}">
      <div class="chips">${[['In 1 month', 30], ['3 months', 91], ['6 months', 182], ['1 year', 365]].map(([t, n]) => `<button type="button" class="chipb" data-w="due" data-n="${n}">${t}</button>`).join('')}<button type="button" class="chipb" data-w="due" data-n="eoy">End of year</button></div>
      <label style="margin-top:20px">How often will you check in?</label>
      <div class="seg3 f4" data-fq>${Object.entries(FREQ).map(([k, f]) => `<button type="button" data-w="freq" data-v="${k}" aria-pressed="${freqOf(d) === k}">${f.label}</button>`).join('')}</div>
      <p class="hint" style="margin:6px 0 0">Taaklaro flags the goal when a check-in is missed. Pick what fits: daily habits, weekly for most goals, monthly for slow ones.</p>
      <label style="margin-top:20px">Milestones</label><div id="wMs">${d.milestones.map(mrow).join('')}</div>
      <div class="chips"><button type="button" class="btn sm" data-w="addm">+ Add milestone</button><button type="button" class="btn sm" data-w="suggest">Suggest milestones</button></div>`,
    review: () => `${kick}<h3 class="q">${Object.values(c).every(Boolean) ? 'Your goal is SMART ✓' : 'Almost there'}</h3><p class="help">${Object.values(c).every(Boolean) ? 'Check it over, then save. You can edit any part later.' : 'Parts without a tick could be stronger — tap Edit to improve them, or save as is.'}</p>
      <div class="rv">${smartRows(d, true)}</div>`
  };
  $('#wzB').innerHTML = B[k]();
  wzLive();
  sheet.scrollTop = 0;
  if (focus && innerWidth > 600) $('#wzB').querySelector('input:not([type=range]),textarea')?.focus();
}
const mrow = m => `<div class="mrow" data-mid="${esc(m.id)}"><input aria-label="Milestone" data-m="text" maxlength="120" placeholder="e.g. Run 10 km" value="${esc(m.text)}"><input aria-label="Milestone date" data-m="due" type="date" value="${esc(m.due || '')}"><button type="button" data-w="rm" aria-label="Remove milestone">×</button></div>`;
function wzLive() {
  const d = wz.d, prev = $('#wPrev');
  if (prev) {
    if (num(d.target) && +d.target !== +d.start) {
      const togo = Math.abs(+d.target - (+d.current || 0)), dir = +d.target > +d.start ? 'up' : 'down';
      prev.innerHTML = `You’ll go from <b>${fmt(d.start)}</b> to <b>${fmt(d.target)} ${esc(d.unit)}</b>${d.startDate ? `, starting ${esc(fmtDate(d.startDate))}` : ''}${togo ? ` — <b>${fmt(togo)}</b> ${esc(d.unit)} to go` : ''}.${dir === 'down' ? ' <span class="hint">(Counting down is fine — e.g. weight or debt.)</span>' : ''}`;
    } else prev.textContent = 'Enter a target that’s different from your starting number.';
  }
  const o = $('#wConfO'), t = $('#wConfT');
  if (o) { const v = +d.conf || 7; o.textContent = v; t.textContent = v <= 4 ? 'That’s low. Consider a smaller target or a later deadline so you can win.' : v <= 7 ? 'A healthy stretch. Make sure you have a plan for the hard weeks.' : 'Great. If it feels too easy, consider a bigger target.'; }
}
function wzInput(e) {
  const f = e.target.dataset.f;
  if (f) { wz.d[f] = e.target.value; if (f === 'conf') wz.d.conf = +e.target.value; wzLive(); markStepper(); return; }
  const mf = e.target.dataset.m;
  if (mf) { const id = e.target.closest('.mrow').dataset.mid, m = wz.d.milestones.find(x => x.id === id); if (m) m[mf] = e.target.value; }
}
function markStepper() { const c = checks(wz.d); document.querySelectorAll('#wzS li').forEach((li, i) => li.classList.toggle('tick', !!c[STEPS[i]])); }
function go(i) { wz.step = i; wz.max = Math.max(wz.max, i); drawStep(); }
function wzClick(e) {
  const b = e.target.closest('[data-w]'); if (!b) return; const a = b.dataset.w, d = wz.d, k = STEPS[wz.step];
  if (a === 'idea') { d.title = b.textContent; $('#w-title').value = d.title; markStepper(); }
  if (a === 'due') {
    const n = b.dataset.n; d.due = n === 'eoy' ? `${new Date().getFullYear()}-12-31` : ymd(addDays(+n));
    if (n === 'eoy' && parseDay(d.due) - todayD() < 21 * DAY) d.due = `${new Date().getFullYear() + 1}-12-31`;
    $('#w-due').value = d.due; markStepper();
  }
  if (a === 'freq') { d.freq = b.dataset.v; b.parentElement.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); }
  if (a === 'addm') { const m = { id: uid(), text: '', due: '', done: false, r: {} }; d.milestones.push(m); $('#wMs').insertAdjacentHTML('beforeend', mrow(m)); $('#wMs').lastElementChild.querySelector('input').focus(); }
  if (a === 'rm') { const id = b.closest('.mrow').dataset.mid; d.milestones = d.milestones.filter(m => m.id !== id); b.closest('.mrow').remove(); }
  if (a === 'suggest') {
    if (!d.due || !num(d.target)) { $('#wzE').textContent = 'Set a target (step M) and a deadline first.'; return; }
    const s0 = +d.start || 0, t = +d.target, a0 = Math.max(Date.now(), startT(d)), span = endOf(d) - a0;
    if (span < 7 * DAY) { $('#wzE').textContent = 'The deadline is too close for milestones.'; return; }
    const isInt = Number.isInteger(s0) && Number.isInteger(t);
    [0.25, 0.5, 0.75].forEach(f => {
      let v = s0 + (t - s0) * f; v = isInt ? Math.round(v) : Math.round(v * 10) / 10;
      const text = `Reach ${fmt(v)} ${d.unit || ''}`.trim();
      if (!d.milestones.some(m => m.text === text)) d.milestones.push({ id: uid(), text, due: ymd(new Date(a0 + span * f)), done: false, r: {} });
    });
    $('#wMs').innerHTML = d.milestones.map(mrow).join('');
  }
  if (a === 'back' && wz.step > 0) go(wz.step - 1);
  if (a === 'go') go(+b.dataset.i);
  if (a === 'next') {
    const c = checks(d), E = msg => { $('#wzE').textContent = msg; };
    if (k === 'goal' && !d.title.trim()) return E('Give your goal a name.');
    if (k === 'M' && !(num(d.target) && +d.target !== +(d.start || 0))) return E('Set a target number different from your start.');
    if (k === 'M' && !d.startDate) return E('Pick a start date.');
    if (k === 'T' && d.due && d.startDate && d.due <= d.startDate) return E('The deadline must be after the start date (' + fmtDate(d.startDate) + ').');
    if (k === 'T' && !d.due) return E('Pick a deadline.');
    if (['S', 'A', 'R'].includes(k) && !c[k] && !wz.nudged[k]) { wz.nudged[k] = true; return E('A little more detail makes this stronger. Tap Next again to skip.'); }
    if (k === 'review') return wzSave();
    go(wz.step + 1);
  }
}
function wzSave() {
  const d = wz.d;
  d.title = d.title.trim(); d.start = +d.start || 0; d.target = +d.target; d.current = num(d.current) ? +d.current : d.start; d.conf = +d.conf || 7;
  d.milestones = d.milestones.filter(m => (m.text || '').trim()).map(m => ({ ...m, text: m.text.trim() }));
  if (wz.orig) {
    for (const m of wz.orig.milestones || []) if (!d.milestones.find(x => x.id === m.id))
      for (const [p, r] of Object.entries(m.r || {})) if (r?.id) cfg.pendingDeletes.push({ p, L: r.L, id: r.id, parent: r.parent });
    Object.assign(wz.orig, d); delete wz.orig.example; delete wz.orig.flag;
    closeSheet(); change(); toast('Goal updated'); detail(wz.orig.id);
  } else {
    goals.push(d); closeSheet(); change(); toast('Goal saved — let’s go!');
  }
}

/* ================= check-in wizard ================= */
// Steps through every open goal: new number, milestone ticks, a note, then a summary.
let ci = null;
function checkin(all) {
  let act = goals.filter(g => !g.done).map(g => ({ g, s: status(g), c: cadence(g) }));
  if (!act.length) { toast('No open goals to check in on'); return; }
  if (!all && act.some(x => x.c.due || x.c.missed)) act = act.filter(x => x.c.due || x.c.missed);
  const rank = (s, c) => c.missed ? 0 : s.col === 'over' ? 1 : s.col === 'risk' ? 2 : s.why.length ? 3 : 4;
  act.sort((x, y) => rank(x.s, x.c) - rank(y.s, y.c) || (x.g.due < y.g.due ? -1 : 1));
  ci = { ids: act.map(x => x.g.id), i: 0, before: Object.fromEntries(act.map(x => [x.g.id, { p: x.s.p, label: x.s.label, col: x.s.col, v: x.g.current }])), touched: new Set(), flagged: new Set() };
  openSheet(`<div class="sh-head"><h2>Check-in</h2><button type="button" class="x" data-act="close" aria-label="Close">×</button></div>
  <div class="cibar" aria-hidden="true"><i id="ciBar"></i></div><div class="wzb" id="ciB"></div>
  <div class="wzf"><button type="button" class="btn" data-c="back" id="ciBack">Back</button><span style="flex:1"></span><button type="button" class="btn" data-c="skip" id="ciSkip">Skip</button><button type="button" class="btn go" data-c="next" id="ciNext">Save &amp; next</button></div>`);
  sheet.onclick = ciClick;
  sheet.oninput = sheet.onchange = e => { if (e.target.id === 'ciV') cvFromValue(); ciLive(); };
  ciDraw();
}
const stepOf = g => { const r = Math.abs(+g.target - (+g.start || 0)); const ints = Number.isInteger(+g.target) && Number.isInteger(+g.start || 0); return ints ? (r >= 200 ? Math.pow(10, Math.floor(Math.log10(r / 20))) : 1) : (r >= 20 ? 1 : 0.1); };
function ciDraw() {
  const n = ci.ids.length;
  $('#ciBar').style.width = `${Math.round(ci.i / n * 100)}%`;
  if (ci.i >= n) return ciSummary();
  const g = goals.find(x => x.id === ci.ids[ci.i]); if (!g) { ci.i++; return ciDraw(); }
  const s = status(g), last = g.log?.length ? g.log[g.log.length - 1] : null, today = todayD();
  const ago = last ? Math.round((today - parseDay(last.d)) / DAY) : null;
  const ms = [...(g.milestones || [])].sort((x, y) => x.done - y.done || ((x.due || '9') < (y.due || '9') ? -1 : 1));
  $('#ciBack').style.visibility = ci.i ? 'visible' : 'hidden';
  $('#ciNext').innerHTML = ci.i === n - 1 ? 'Save &amp; finish' : 'Save &amp; next';
  $('#ciB').innerHTML = `<p class="kick">Goal ${ci.i + 1} of ${n}</p>
  <h3 class="q">${esc(g.title)}</h3>
  <p class="help"><span class="pill c-${s.col}">${s.label}</span> &nbsp;${esc(dueText(g))} · target ${fmt(g.target)} ${esc(g.unit)} by ${esc(fmtDate(g.due))}</p>
  ${(() => { const c = cadence(g); return `<p class="hint" style="margin:0">${c.f.label} check-ins · ${c.missed ? `<b class="red">${esc(missedText(c))}</b>` : esc(c.dueText)}</p>${periodStrip(g, c, 8)}`; })()}
  ${s.why.length ? `<ul class="why">${s.why.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
  <label>Colour in your progress${g.metric ? ` — ${esc(g.metric)}` : ''}</label>
  <div class="cmeter" id="ciCM"><canvas id="ciCv" role="img" aria-label="Colouring meter. Colour it in with a stylus or finger to show your progress."></canvas></div>
  <div class="mscale"><span>${fmt(g.start)} ${esc(g.unit)}</span><span>${fmt(g.target)} ${esc(g.unit)}</span></div>
  <div class="ctools"><button type="button" class="btn sm" data-c="erase" id="ciEr" aria-pressed="false">Eraser</button><button type="button" class="btn sm" data-c="clear">Start over</button><span style="flex:1"></span>
  <div class="stepr"><button type="button" class="ib" data-c="minus" aria-label="Decrease">−</button><input id="ciV" type="number" step="any" inputmode="decimal" aria-label="Exact value" value="${esc(g.current)}"><button type="button" class="ib" data-c="plus" aria-label="Increase">+</button><span>${esc(g.unit)}</span></div></div>
  <p class="hint" style="margin-top:6px">Colour in from where the blue ends. The more you fill, the further along you are. <span class="key"><i class="k1"></i>before</span> <span class="key"><i class="k2"></i>this check-in</span> <span class="key"><i class="k3"></i>where you should be today</span></p>
  <p class="hint">${last ? `Last update: ${fmt(last.v)} ${esc(g.unit)} on ${esc(fmtShort(last.d))}${ago ? ` (${plural(ago, 'day')} ago)` : ' (today)'}` : 'No progress logged yet.'}</p>
  <div class="preview" id="ciPrev"></div>
  ${ms.length ? `<label>Milestones</label><ul class="ms">${ms.map(m => `<li><label><input type="checkbox" data-cm="${esc(m.id)}" ${m.done ? 'checked' : ''}><span>${esc(m.text)}</span>${m.due ? `<small class="${!m.done && parseDay(m.due) < today ? 'late' : ''}">${esc(fmtShort(m.due))}</small>` : ''}</label></li>`).join('')}</ul>` : ''}
  <div class="qa"><p class="ql"><span class="L on">R</span>Is this goal still relevant to you?</p><div class="seg3" data-q="rel">${[['yes', 'Yes'], ['unsure', 'Not sure'], ['no', 'No']].map(([v, t]) => `<button type="button" data-qv="${v}" aria-pressed="${v === 'yes'}">${t}</button>`).join('')}</div>
  <p class="ql"><span class="L on">A</span>Is it still achievable by ${esc(fmtShort(g.due))}?</p><div class="seg3" data-q="ach">${[['yes', 'Yes'], ['adjust', 'Needs adjusting'], ['no', 'No']].map(([v, t]) => `<button type="button" data-qv="${v}" aria-pressed="${v === 'yes'}">${t}</button>`).join('')}</div>
  <p class="hint" id="ciQh"></p></div>
  <label for="ciN">Note <span class="hint">(optional — what helped, what got in the way)</span></label><textarea id="ciN" rows="2" maxlength="300" placeholder="e.g. Missed two runs with a cold, back on track this week."></textarea>
  <label class="cidone"><input type="checkbox" id="ciDone"> I’ve achieved this goal — mark it complete</label>`;
  ciLive();
  sheet.scrollTop = 0;
  cvInit(g, s);
}
function ciLive() {
  if (!ci || ci.i >= ci.ids.length) return;
  const g = goals.find(x => x.id === ci.ids[ci.i]), v = $('#ciV')?.value; if (!g || !$('#ciPrev')) return;
  if (!num(v)) { $('#ciPrev').textContent = 'Enter a number.'; return; }
  const sim = { ...g, current: +v, done: $('#ciDone').checked, log: [...(g.log || []), { d: ymd(new Date()), v: +v }] };
  const s0 = status(g), s1 = status(sim), d = +v - (+g.current || 0);
  $('#ciPrev').innerHTML = `<b>${Math.round(s1.p * 100)}%</b> done${d ? ` <span class="hint">(${d > 0 ? '+' : ''}${fmt(d)} ${esc(g.unit)})</span>` : ''} · <span class="pill c-${s1.col}">${s1.label}</span>${s1.col !== s0.col ? ` <span class="hint">was ${s0.label}</span>` : ''}
  ${!sim.done && s1.p >= 1 ? '<br><span class="hint">You’ve hit the target — tick “achieved” below to complete it.</span>' : ''}`;
}

/* ---------- colouring meter (stylus + finger) ----------
   A canvas shaped like a fat progress bar. Earlier progress is pre-filled in blue.
   You colour beyond it freehand; a column counts as coloured once about half of it is filled,
   and progress = how far the colouring runs without a gap. Stylus pressure changes the line width. */
let cv = null;
const themeDark = () => { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; };
const COLS = 60;
function cvInit(g, s) {
  const el = $('#ciCv'); if (!el) return;
  const box = el.parentElement, dpr = Math.min(3, devicePixelRatio || 1), w = box.clientWidth, h = Math.round(Math.max(120, Math.min(170, w * 0.32)));
  el.width = w * dpr; el.height = h * dpr; el.style.width = w + 'px'; el.style.height = h + 'px';
  const paint = document.createElement('canvas'); paint.width = el.width; paint.height = el.height;
  const pad = 8, r = Math.min(26, h / 4);
  cv = { el, ctx: el.getContext('2d'), paint, pctx: paint.getContext('2d', { willReadFrequently: true }), w, h, dpr, pad, r, g, base: pct(g), pace: g.done ? null : s.e, val: pct(g), erasing: false, last: null, raf: 0, painted: false };
  const pc = cv.pctx; pc.setTransform(dpr, 0, 0, dpr, 0, 0); shape(pc); pc.clip();
  pc.lineCap = pc.lineJoin = 'round';
  el.onpointerdown = cvDown; el.onpointermove = cvMove; el.onpointerup = el.onpointercancel = el.onlostpointercapture = cvUp;
  cvFromValue();
}
function shape(c) { const { pad, w, h, r } = cv; c.beginPath(); c.roundRect(pad, pad, w - 2 * pad, h - 2 * pad, r); }
const fx = f => cv.pad + f * (cv.w - 2 * cv.pad);
function crayon() { const g = cv.pctx.createLinearGradient(cv.pad, 0, cv.w - cv.pad, 0); g.addColorStop(0, '#ffb703'); g.addColorStop(0.55, '#ff7a1a'); g.addColorStop(1, '#ef3b4f'); return g; }
function cvDraw() {
  const { ctx, w, h, dpr, pad } = cv, dark = themeDark();
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.el.width, cv.el.height);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.save(); shape(ctx); ctx.clip();
  ctx.fillStyle = dark ? '#181b23' : '#ffffff'; ctx.fillRect(0, 0, w, h);
  // faint guide grid every 10%
  ctx.strokeStyle = dark ? 'rgba(255,255,255,.07)' : 'rgba(0,0,0,.06)'; ctx.lineWidth = 1;
  for (let i = 1; i < 10; i++) { const x = Math.round(fx(i / 10)) + .5; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(cv.paint, 0, 0); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // earlier progress (locked), drawn over the colouring
  const blueTo = Math.min(cv.base, cv.val);
  if (blueTo > 0) { ctx.fillStyle = dark ? '#5b97ff' : '#1f63e0'; ctx.fillRect(0, 0, fx(blueTo), h); }
  ctx.restore();
  // pace marker
  if (cv.pace !== null) {
    const x = fx(cv.pace); ctx.save(); ctx.setLineDash([6, 5]); ctx.lineWidth = 2.5; ctx.strokeStyle = dark ? '#eceef2' : '#2b2f38';
    ctx.beginPath(); ctx.moveTo(x, pad - 4); ctx.lineTo(x, h - pad + 4); ctx.stroke(); ctx.restore();
  }
  // outline + current-value edge
  ctx.lineWidth = 2.5; ctx.strokeStyle = dark ? '#3a3f4b' : '#cfd3da'; shape(ctx); ctx.stroke();
  if (cv.val > cv.base + 0.001 && cv.val < 1) { ctx.fillStyle = dark ? '#fff' : '#2b2f38'; ctx.beginPath(); ctx.arc(fx(cv.val), h - pad, 5, 0, 7); ctx.fill(); }
}
function cvPos(e) { const b = cv.el.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; }
function cvWidth(e) { if (e.pointerType === 'pen') return 6 + 26 * (e.pressure || 0.5); if (e.pointerType === 'mouse') return 22; return Math.max(22, Math.min(40, (e.width || 0) * 0.9 || 28)); }
function cvStroke(e) {
  const pc = cv.pctx, pts = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  pc.globalCompositeOperation = cv.erasing || (e.buttons & 32) ? 'destination-out' : 'source-over';
  pc.strokeStyle = crayon();
  for (const p of (pts.length ? pts : [e])) {
    const q = cvPos(p); pc.lineWidth = cvWidth(p) * (pc.globalCompositeOperation === 'destination-out' ? 1.6 : 1);
    pc.beginPath(); pc.moveTo(cv.last ? cv.last.x : q.x - 0.1, cv.last ? cv.last.y : q.y); pc.lineTo(q.x, q.y); pc.stroke();
    cv.last = q;
  }
  cv.painted = true;
  if (!cv.raf) cv.raf = requestAnimationFrame(() => { cv.raf = 0; cvMeasure(); cvDraw(); });
}
function cvDown(e) { if (e.button > 0 && e.pointerType === 'mouse') return; e.preventDefault(); cv.el.setPointerCapture(e.pointerId); cv.last = null; cvStroke(e); }
function cvMove(e) { if (!cv.el.hasPointerCapture(e.pointerId)) return; e.preventDefault(); cvStroke(e); }
function cvUp() { cv.last = null; }
// How far does the colouring reach (from the blue edge, without gaps)?
function cvMeasure() {
  const { pctx, dpr, pad, w, h } = cv, X0 = Math.round(pad * dpr), W = Math.round((w - 2 * pad) * dpr), Y0 = Math.round((pad + 6) * dpr), H = Math.round((h - 2 * pad - 12) * dpr);
  const data = pctx.getImageData(X0, Y0, W, H).data, stepX = Math.max(1, Math.round(dpr * 2)), stepY = Math.max(2, Math.round(H / 24));
  let c = Math.floor(cv.base * COLS + 1e-9);
  for (; c < COLS; c++) {
    const xa = Math.floor(c / COLS * W), xb = Math.floor((c + 1) / COLS * W);
    let tot = 0, hit = 0;
    for (let y = 0; y < H; y += stepY) for (let x = xa; x < xb; x += stepX) { tot++; if (data[(y * W + x) * 4 + 3] > 60) hit++; }
    if (!tot || hit / tot < 0.45) break;
  }
  const f = c >= COLS ? 1 : Math.max(cv.base, c / COLS);
  cv.val = f;
  const g = cv.g, s0 = +g.start || 0, t = +g.target;
  let v = f <= cv.base + 1e-9 ? +g.current : s0 + (t - s0) * f;
  const st = stepOf(g); v = Math.round(v / st) * st; v = Math.round(v * 1000) / 1000;
  $('#ciV').value = String(v); ciLive();
}
// Typed or −/+ value: show it as a neatly coloured band instead of the freehand strokes.
function cvFromValue() {
  if (!cv || !$('#ciV')) return;
  const g = cv.g, v = $('#ciV').value, s0 = +g.start || 0, t = +g.target;
  const f = num(v) && t !== s0 ? Math.max(0, Math.min(1, (+v - s0) / (t - s0))) : cv.base;
  const pc = cv.pctx; pc.save(); pc.setTransform(1, 0, 0, 1, 0, 0); pc.globalCompositeOperation = 'source-over'; pc.clearRect(0, 0, cv.paint.width, cv.paint.height); pc.restore();
  if (f > cv.base) { pc.globalCompositeOperation = 'source-over'; pc.fillStyle = crayon(); pc.fillRect(fx(cv.base), 0, fx(f) - fx(cv.base), cv.h); }
  cv.val = f; cvDraw();
}
addEventListener('resize', () => { if (cv && document.body.contains(cv.el) && Math.abs(cv.el.parentElement.clientWidth - cv.w) > 20) { const g = cv.g; cvInit(g, status(g)); } });

function ciQhint() {
  const q = k => sheet.querySelector(`[data-q=${k}] [aria-pressed=true]`)?.dataset.qv;
  const rel = q('rel'), ach = q('ach'), el = $('#ciQh'); if (!el) return;
  el.textContent = rel === 'no' ? 'If it no longer matters, it’s fine to let it go: tick “achieved” only if you finished it, otherwise delete or rework it after this check-in.'
    : ach === 'no' || ach === 'adjust' ? 'You’ll get a shortcut to adjust the target or deadline at the end of the check-in.'
    : rel === 'unsure' ? 'Worth a rethink. You’ll get a shortcut to revisit “why it matters” at the end.' : '';
}
function ciSave() {
  const g = goals.find(x => x.id === ci.ids[ci.i]); if (!g) return true;
  const v = $('#ciV').value, note = $('#ciN').value.trim();
  if (!num(v)) { toast('Enter a number, or tap Skip'); return false; }
  const t = ymd(new Date()), changed = +v !== +g.current || note;
  g.current = +v; g.log = g.log || [];
  if (changed || !g.log.length || g.log[g.log.length - 1].d !== t) {
    const entry = { d: t, v: +v, ...(note ? { n: note } : {}) };
    if (g.log.length && g.log[g.log.length - 1].d === t) g.log[g.log.length - 1] = { ...g.log[g.log.length - 1], ...entry }; else g.log.push(entry);
    if (g.log.length > 120) g.log.shift();
  }
  sheet.querySelectorAll('[data-cm]').forEach(cb => { const m = g.milestones.find(x => x.id === cb.dataset.cm); if (m) m.done = cb.checked; });
  const qv = q => sheet.querySelector(`[data-q=${q}] [aria-pressed=true]`)?.dataset.qv || 'yes';
  const rel = qv('rel'), ach = qv('ach');
  const le = g.log[g.log.length - 1]; if (le && le.d === t) { le.rel = rel; le.ach = ach; }
  if (rel !== 'yes' || ach !== 'yes') { g.flag = { rel, ach, d: t }; ci.flagged.add(g.id); } else { delete g.flag; ci.flagged.delete(g.id); }
  if ($('#ciDone').checked) { g.done = true; delete g.flag; }
  delete g.example; ci.touched.add(g.id); save();
  return true;
}
function ciClick(e) {
  const qb = e.target.closest('[data-qv]');
  if (qb) { qb.parentElement.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === qb)); ciQhint(); return; }
  const b = e.target.closest('[data-c]'); if (!b) return; const a = b.dataset.c;
  if (a === 'adjust') { const id = b.dataset.id, step = +b.dataset.step; closeSheet(); ci = null; change(); const g = goals.find(x => x.id === id); if (g) wizard(g, step); return; }
  if (a === 'minus' || a === 'plus') { const g = goals.find(x => x.id === ci.ids[ci.i]), inp = $('#ciV'), st = stepOf(g); inp.value = String(Math.round(((+inp.value || 0) + (a === 'plus' ? st : -st)) * 1000) / 1000); cvFromValue(); ciLive(); }
  if (a === 'erase' && cv) { cv.erasing = !cv.erasing; b.setAttribute('aria-pressed', cv.erasing); b.classList.toggle('blue', cv.erasing); }
  if (a === 'clear' && cv) { $('#ciV').value = String(cv.g.current); cvFromValue(); ciLive(); }
  if (a === 'back' && ci.i > 0) { ci.i--; ciDraw(); }
  if (a === 'skip') { ci.i++; ciDraw(); }
  if (a === 'next') { if (ciSave()) { ci.i++; ciDraw(); } }
  if (a === 'finish') { closeSheet(); ci = null; change(); }
}
function ciSummary() {
  const rows = ci.ids.map(id => goals.find(g => g.id === id)).filter(Boolean).map(g => {
    const b = ci.before[g.id], s = status(g), up = Math.round((s.p - b.p) * 100);
    return `<li class="c-${s.col}"><span class="dot"></span><span class="t"><b>${esc(g.title)}</b><span>${ci.touched.has(g.id) ? `${Math.round(b.p * 100)}% → ${Math.round(s.p * 100)}%${up ? ` (${up > 0 ? '+' : ''}${up})` : ''}` : 'Skipped'}${b.label !== s.label ? ` · ${b.label} → ${s.label}` : ''}</span></span><span class="pill">${s.label}</span></li>`;
  });
  const all = ci.ids.map(id => goals.find(g => g.id === id)).filter(Boolean).map(status);
  const good = all.filter(s => s.col === 'on' || s.col === 'done').length, bad = all.filter(s => s.col === 'risk' || s.col === 'over').length;
  $('#ciB').innerHTML = `<p class="kick">All done</p><h3 class="q">${bad ? `${good} on track, ${bad} still behind` : 'Nice — everything is on track'}</h3>
  <p class="help">${bad ? 'For goals still behind, consider adding a milestone, adjusting the target or moving the deadline (Edit with wizard).' : 'See you at the next check-in.'}</p>
  <ul class="att" style="margin-top:12px">${rows.join('')}</ul>
  ${ci.flagged.size ? `<h3 class="sec" style="margin-top:18px">Review these goals</h3><ul class="att">${[...ci.flagged].map(id => goals.find(g => g.id === id)).filter(Boolean).map(g => { const f = g.flag || {}, step = f.ach !== 'yes' ? 2 : 4;
    return `<li class="c-risk"><span class="dot"></span><span class="t"><b>${esc(g.title)}</b><span>${f.rel !== 'yes' ? `Relevant: ${f.rel === 'no' ? 'no' : 'not sure'}` : ''}${f.rel !== 'yes' && f.ach !== 'yes' ? ' · ' : ''}${f.ach !== 'yes' ? `Achievable: ${f.ach === 'no' ? 'no' : 'needs adjusting'}` : ''}</span></span><button class="btn sm" data-c="adjust" data-id="${esc(g.id)}" data-step="${step}">${step === 2 ? 'Adjust target' : 'Revisit why'}</button></li>`; }).join('')}</ul>` : ''}`;
  $('#ciBack').style.visibility = 'hidden'; $('#ciSkip').style.display = 'none';
  $('#ciNext').textContent = 'Done'; $('#ciNext').dataset.c = 'finish';
  $('#ciBar').style.width = '100%';
  cfg.lastCheckin = Date.now(); save();
}

/* ================= auth ================= */
const CONF = window.TAAKLARO_CONFIG || {};
const gid = () => (CONF.googleClientId || '').trim() || cfg.googleId;
const mid = () => (CONF.microsoftClientId || '').trim() || cfg.msId;
const builtIn = p => !!(p === 'google' ? (CONF.googleClientId || '').trim() : (CONF.microsoftClientId || '').trim());
const G_SCOPE = 'https://www.googleapis.com/auth/tasks';
const MS_AUTH = 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
const MS_SCOPE = 'https://graph.microsoft.com/Tasks.ReadWrite offline_access';
let tok = LS.get('tk.tok', {}); const saveTok = () => LS.set('tk.tok', tok);
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const rand = n => b64u(crypto.getRandomValues(new Uint8Array(n)));
class NeedLogin extends Error {}

async function login(p) {
  const state = p[0] + rand(16);
  if (p === 'google') {
    if (!gid()) throw new Error('Google sign-in isn’t set up yet: add the client ID to config.js (or in Settings).');
    LS.set('tk.auth', { state, p });
    location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: gid(), redirect_uri: REDIRECT, response_type: 'token', scope: G_SCOPE, state, include_granted_scopes: 'true' }));
  } else {
    if (!mid()) throw new Error('Microsoft sign-in isn’t set up yet: add the client ID to config.js (or in Settings).');
    if (!crypto.subtle) throw new Error('Open Taaklaro over https to sign in.');
    const v = rand(48), ch = b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)));
    LS.set('tk.auth', { state, p, v });
    location.assign(MS_AUTH + '/authorize?' + new URLSearchParams({ client_id: mid(), response_type: 'code', response_mode: 'query', redirect_uri: REDIRECT, scope: MS_SCOPE, state, code_challenge: ch, code_challenge_method: 'S256' }));
  }
}
async function msToken(params) {
  const r = await fetch(MS_AUTH + '/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: mid(), scope: MS_SCOPE, ...params }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error_description || j.error || 'Microsoft sign-in failed').split(/\r?\n/)[0]);
  tok.microsoft = { at: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 - 60000, rt: j.refresh_token || tok.microsoft?.rt }; saveTok();
}
async function handleReturn() {
  const h = new URLSearchParams(location.hash.slice(1)), q = new URLSearchParams(location.search);
  const state = h.get('state') || q.get('state'); if (!state) return null;
  const pend = LS.get('tk.auth', null); LS.del('tk.auth'); history.replaceState(null, '', REDIRECT);
  if (!pend || pend.state !== state) { toast('That sign-in didn’t match. Please try again.'); return null; }
  const err = h.get('error') || q.get('error');
  if (err) { toast('Sign-in stopped: ' + (q.get('error_description') || err).split(/\r?\n/)[0]); return null; }
  try {
    if (pend.p === 'google') tok.google = { at: h.get('access_token'), exp: Date.now() + (+h.get('expires_in') || 3600) * 1000 - 60000 };
    else await msToken({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: REDIRECT, code_verifier: pend.v });
  } catch (e) { toast(e.message); return null; }
  saveTok(); cfg.provider = pend.p; save(); return pend;
}
async function accessToken(p) {
  const t = tok[p]; if (t?.at && t.exp > Date.now()) return t.at;
  if (p === 'microsoft' && t?.rt) { try { await msToken({ grant_type: 'refresh_token', refresh_token: t.rt }); return tok.microsoft.at; } catch {} }
  throw new NeedLogin();
}
async function api(p, url, opt = {}, retry = true) {
  const at = await accessToken(p);
  const r = await fetch(url, { method: opt.method || 'GET', headers: { Authorization: 'Bearer ' + at, ...(opt.body ? { 'Content-Type': 'application/json' } : {}) }, body: opt.body ? JSON.stringify(opt.body) : undefined });
  if (r.status === 401) { if (tok[p]) tok[p].exp = 0; saveTok(); if (retry) return api(p, url, opt, false); throw new NeedLogin(); }
  if (r.status === 404 || r.status === 410) return null;
  if (!r.ok) { let m = r.statusText; try { const j = await r.json(); m = j.error?.message || m; } catch {} throw new Error(`${PNAME[p]}: ${m} (${r.status})`); }
  const txt = await r.text(); return txt ? JSON.parse(txt) : {};
}

/* ================= provider adapters ================= */
const GT = 'https://tasks.googleapis.com/tasks/v1', GR = 'https://graph.microsoft.com/v1.0/me/todo', E = encodeURIComponent;
const A = {
  google: {
    async ensureList(name) {
      const id = cfg.lists.google; if (id && cfg.lists.googleName === name && await api('google', `${GT}/users/@me/lists/${E(id)}`)) return id;
      let page = '', found = null;
      do { const r = await api('google', `${GT}/users/@me/lists?maxResults=100${page ? '&pageToken=' + E(page) : ''}`); found = (r?.items || []).find(l => l.title === name); page = r?.nextPageToken; } while (!found && page);
      found = found || await api('google', `${GT}/users/@me/lists`, { method: 'POST', body: { title: name } });
      cfg.lists.google = found.id; cfg.lists.googleName = name; save(); return found.id;
    },
    body: x => ({ title: x.title, status: x.done ? 'completed' : 'needsAction', ...(x.done ? {} : { completed: null }), ...(x.notes !== undefined ? { notes: x.notes } : {}), ...(x.due ? { due: x.due + 'T00:00:00.000Z' } : {}) }),
    async get(L, id) { const t = await api('google', `${GT}/lists/${E(L)}/tasks/${E(id)}`); return t && !t.deleted ? { done: t.status === 'completed' } : null; },
    async create(L, x) { return (await api('google', `${GT}/lists/${E(L)}/tasks`, { method: 'POST', body: this.body(x) })).id; },
    update(L, id, x) { return api('google', `${GT}/lists/${E(L)}/tasks/${E(id)}`, { method: 'PATCH', body: this.body(x) }); },
    del(L, id) { return api('google', `${GT}/lists/${E(L)}/tasks/${E(id)}`, { method: 'DELETE' }); },
    subGet(L, pid, id) { return this.get(L, id); },
    async subCreate(L, pid, x) { return (await api('google', `${GT}/lists/${E(L)}/tasks?parent=${E(pid)}`, { method: 'POST', body: this.body(x) })).id; },
    subUpdate(L, pid, id, x) { return this.update(L, id, x); },
    subDel(L, pid, id) { return this.del(L, id); }
  },
  microsoft: {
    async ensureList(name) {
      const id = cfg.lists.microsoft; if (id && cfg.lists.microsoftName === name && await api('microsoft', `${GR}/lists/${E(id)}`)) return id;
      let url = `${GR}/lists`, found = null;
      while (url && !found) { const r = await api('microsoft', url); found = (r?.value || []).find(l => l.displayName === name); url = r?.['@odata.nextLink']; }
      found = found || await api('microsoft', `${GR}/lists`, { method: 'POST', body: { displayName: name } });
      cfg.lists.microsoft = found.id; cfg.lists.microsoftName = name; save(); return found.id;
    },
    body: x => ({ title: x.title, status: x.done ? 'completed' : 'notStarted', ...(x.notes !== undefined ? { body: { content: x.notes, contentType: 'text' } } : {}), ...(x.due ? { dueDateTime: { dateTime: x.due + 'T12:00:00', timeZone: 'UTC' } } : {}) }),
    async get(L, id) { const t = await api('microsoft', `${GR}/lists/${E(L)}/tasks/${E(id)}`); return t ? { done: t.status === 'completed' } : null; },
    async create(L, x) { return (await api('microsoft', `${GR}/lists/${E(L)}/tasks`, { method: 'POST', body: this.body(x) })).id; },
    update(L, id, x) { return api('microsoft', `${GR}/lists/${E(L)}/tasks/${E(id)}`, { method: 'PATCH', body: this.body(x) }); },
    del(L, id) { return api('microsoft', `${GR}/lists/${E(L)}/tasks/${E(id)}`, { method: 'DELETE' }); },
    // To Do "steps" (checklist items) have no due date, so milestone dates appear in the task notes instead.
    async subGet(L, pid, id) { const c = await api('microsoft', `${GR}/lists/${E(L)}/tasks/${E(pid)}/checklistItems/${E(id)}`); return c ? { done: !!c.isChecked } : null; },
    async subCreate(L, pid, x) { return (await api('microsoft', `${GR}/lists/${E(L)}/tasks/${E(pid)}/checklistItems`, { method: 'POST', body: { displayName: x.title, isChecked: x.done } })).id; },
    subUpdate(L, pid, id, x) { return api('microsoft', `${GR}/lists/${E(L)}/tasks/${E(pid)}/checklistItems/${E(id)}`, { method: 'PATCH', body: { displayName: x.title, isChecked: x.done } }); },
    subDel(L, pid, id) { return api('microsoft', `${GR}/lists/${E(L)}/tasks/${E(pid)}/checklistItems/${E(id)}`, { method: 'DELETE' }); }
  }
};
// The task's due date is the next check-in, so the task app reminds you. A missed check-in leaves it overdue.
function taskDue(g) {
  if (g.done) return g.due;
  const c = cadence(g), t = ymd(new Date());
  let end;
  if ((g.startDate || t) > t) end = periodRange(g, 0)[1];
  else if (c.missed && !c.doneNow) end = periodRange(g, c.cur - 1)[1];
  else end = c.doneNow ? periodRange(g, c.cur + 1)[1] : c.curR[1];
  return end < g.due ? end : g.due;
}
const notes = g => {
  const s = status(g), ms = g.milestones || [];
  const c = cadence(g), nd = taskDue(g);
  return [`${s.label} · ${Math.round(s.p * 100)}% done`,
    ...(g.done ? [] : [`Next check-in: ${fmtDate(nd)} (${FREQ[freqOf(g)].adj})${c.missed ? ' · ' + missedText(c).toUpperCase() : ''}`]),
    `Deadline: ${fmtDate(g.due)}`,
    ...(g.flag ? ['Flagged at last check-in for review'] : []), '',
    `S — ${g.specific || '—'}`,
    `M — ${g.metric ? g.metric + ': ' : ''}${fmt(g.current)} of ${fmt(g.target)} ${g.unit || ''}`.trim() + (g.startDate ? ` (measuring from ${fmtDate(g.startDate)})` : ''),
    `A — ${g.achievable || '—'}`,
    `R — ${g.relevant || '—'}`,
    `T — by ${fmtDate(g.due)} · check in ${FREQ[freqOf(g)].adj}`,
    ...(ms.length ? ['', 'Milestones:', ...ms.map(m => `${m.done ? '✓' : '○'} ${m.text}${m.due ? ' — ' + fmtDate(m.due) : ''}`)] : []),
    '', 'Managed in Taaklaro. Tick tasks off here and they sync back.'].join('\n');
};

/* ================= sync engine ================= */
let syncing = false;
async function sync({ silent = false } = {}) {
  const p = cfg.provider;
  if (p === 'none') { if (!silent) settings(); return; }
  if (syncing) return;
  if (silent && !(tok[p]?.at && tok[p].exp > Date.now()) && !(p === 'microsoft' && tok[p]?.rt)) { $('#chip').textContent = 'Tap sync to sign in'; return; }
  syncing = true; $('#syncBtn').disabled = true; $('#chip').textContent = 'Syncing…';
  try {
    const ad = A[p], L = await ad.ensureList(cfg.listName || 'Taaklaro goals');
    const keep = [];
    for (const d of cfg.pendingDeletes) {
      if (d.p !== p) { keep.push(d); continue; }
      try { d.parent ? await ad.subDel(d.L, d.parent, d.id) : await ad.del(d.L, d.id); } catch (e) { if (e instanceof NeedLogin) throw e; }
    }
    cfg.pendingDeletes = keep; save();
    let pulled = 0;
    for (const g of goals) {
      g.r = g.r || {}; let r = g.r[p]; if (r && r.L !== L) r = null;
      const rem = r ? await ad.get(L, r.id) : null;
      let changed = false;
      if (r && rem && rem.done !== r.done) { g.done = rem.done; pulled++; changed = true; }
      for (const m of g.milestones || []) {
        const mr = m.r?.[p];
        if (rem && mr && mr.parent === r.id) { const mrem = await ad.subGet(L, r.id, mr.id); if (mrem && mrem.done !== mr.done) { m.done = mrem.done; pulled++; changed = true; } mr._rem = !!mrem; }
      }
      const x = { title: g.title, notes: notes(g), due: taskDue(g), done: g.done }, h = JSON.stringify(x);
      if (!rem) r = { id: await ad.create(L, x), L, h };
      else if (r.h !== h || changed) { await ad.update(L, r.id, x); r.h = h; }
      r.done = g.done; g.r[p] = r;
      for (const m of g.milestones || []) {
        m.r = m.r || {}; let mr = m.r[p];
        const exists = mr && mr.parent === r.id && mr._rem;
        const mx = { title: m.text, done: m.done, due: m.due }, mh = JSON.stringify(mx);
        if (!exists) mr = { id: await ad.subCreate(L, r.id, mx), parent: r.id, h: mh };
        else if (mr.h !== mh) { await ad.subUpdate(L, r.id, mr.id, mx); mr.h = mh; }
        delete mr._rem; mr.done = m.done; m.r[p] = mr;
      }
      save();
    }
    cfg.lastSync = Date.now(); save(); render();
    if (!modal.hidden && pulled) closeSheet();
    if (!silent || pulled) toast(pulled ? `Synced — picked up ${plural(pulled, 'change')} from ${PNAME[p]}` : `Synced with ${PNAME[p]}`);
  } catch (e) {
    if (e instanceof NeedLogin) { if (silent) $('#chip').textContent = 'Tap sync to sign in'; else { LS.set('tk.syncAfter', 1); try { await login(p); } catch (x) { toast(x.message); } } }
    else { $('#chip').textContent = 'Sync failed'; toast(e.message || 'Sync failed'); }
  } finally { syncing = false; $('#syncBtn').disabled = false; }
}
$('#syncBtn').addEventListener('click', () => sync());

/* ================= settings ================= */
function settings() {
  const conn = q => !!(tok[q]?.at && tok[q].exp > Date.now() || tok[q]?.rt);
  openSheet(`<div class="sh-head"><h2>Settings</h2><button type="button" class="x" data-act="close" aria-label="Close">×</button></div>
  <label>Sync goals to</label>
  <div class="seg" role="radiogroup">${[['none', 'Off'], ['google', 'Google Tasks'], ['microsoft', 'Outlook.com / To Do']].map(([k, t]) => `<label><input type="radio" name="prov" value="${k}" ${cfg.provider === k ? 'checked' : ''}>${t}</label>`).join('')}</div>
  <div id="pbox"></div>
  <label for="s-list">Task list name</label><input id="s-list" maxlength="60" value="${esc(cfg.listName)}">
  <p class="hint">Each goal becomes a task in this list (created if missing), due on its next check-in, with the SMART plan and deadline in its notes. Milestones become subtasks (Google) or steps (To Do). Ticking them off there syncs back here.</p>
  <div class="box"><b>Backup</b><p class="hint" style="margin:4px 0 10px">Goals are stored in this browser on this device. Export a copy now and then, or to move to another device.</p>
    <div class="acts" style="margin:0"><button class="btn" data-s="export">Export goals</button><label class="btn" style="margin:0">Import<input type="file" accept="application/json,.json" id="imp" hidden></label></div></div>
  <p class="err" id="serr"></p>`);
  const pbox = () => {
    const q = sheet.querySelector('[name=prov]:checked').value;
    if (q === 'none') { $('#pbox').innerHTML = ''; return; }
    const G = q === 'google';
    if (builtIn(q)) {
      $('#pbox').innerHTML = `<div class="acts" style="margin-top:12px">${conn(q) ? `<button class="btn blue" data-s="syncnow">Sync now</button><button class="btn" data-s="logout">Sign out</button>` : `<button class="btn blue" data-s="connect">Sign in with ${G ? 'Google' : 'Microsoft'}</button>`}</div>
      <p class="hint">${conn(q) ? `Signed in. Goals sync to ${PNAME[q]}.` : `You’ll be asked to allow Taaklaro to manage your ${G ? 'Google Tasks' : 'Microsoft To Do tasks'}.`}${G ? ' Google asks you to sign in again after about an hour; tapping sync handles it.' : ''}</p>`;
      return;
    }
    $('#pbox').innerHTML = `<p class="hint" style="margin:10px 0 0">Sign-in isn’t built into this copy of Taaklaro yet. The app owner can add the client ID to <b>config.js</b> once for everyone, or you can paste one here.</p><label for="s-id">${G ? 'Google OAuth client ID' : 'Microsoft application (client) ID'}</label>
    <input id="s-id" autocomplete="off" spellcheck="false" placeholder="${G ? '1234…apps.googleusercontent.com' : '00000000-0000-0000-0000-000000000000'}" value="${esc(G ? cfg.googleId : cfg.msId)}">
    <div class="acts" style="margin-top:10px">${conn(q) ? `<button class="btn blue" data-s="syncnow">Sync now</button><button class="btn" data-s="logout">Sign out</button>` : `<button class="btn blue" data-s="connect">Connect ${G ? 'Google' : 'Microsoft'} account</button>`}</div>
    <details class="box"><summary><b>One-time setup</b> (about 5 minutes)</summary>
    ${G ? `<ol><li>Open <a href="https://console.cloud.google.com/" target="_blank" rel="noopener">console.cloud.google.com</a> and create a project.</li><li>APIs &amp; Services → Library → enable <b>Google Tasks API</b>.</li><li>OAuth consent screen: <b>External</b>, add an app name (Taaklaro) and your email. Under <b>Audience → Test users</b>, add your Gmail address.</li><li>Clients → Create client → <b>Web application</b>. Authorised JavaScript origin:<code>${esc(location.origin)}</code>Authorised redirect URI:<code>${esc(REDIRECT)}</code></li><li>Copy the Client ID above and tap Connect.</li></ol>`
    : `<ol><li>Open <a href="https://entra.microsoft.com/" target="_blank" rel="noopener">entra.microsoft.com</a> (a free Azure account gives you a directory) → App registrations → <b>New registration</b>.</li><li>Supported accounts: <b>Personal Microsoft accounts only</b>.</li><li>Redirect URI: platform <b>Single-page application (SPA)</b>:<code>${esc(REDIRECT)}</code></li><li>API permissions → Microsoft Graph → Delegated → <b>Tasks.ReadWrite</b>.</li><li>Copy the <b>Application (client) ID</b> above and tap Connect.</li></ol>`}
    <button class="btn sm" data-s="copy">Copy redirect URI</button></details>`;
  };
  pbox();
  const persist = () => {
    const q = sheet.querySelector('[name=prov]:checked').value, id = $('#s-id')?.value.trim();
    if (q === 'google' && id !== undefined) cfg.googleId = id;
    if (q === 'microsoft' && id !== undefined) cfg.msId = id;
    cfg.listName = $('#s-list').value.trim() || 'Taaklaro goals'; cfg.provider = q; save(); chip(); return q;
  };
  sheet.onchange = e => {
    if (e.target.name === 'prov') { persist(); pbox(); }
    if (e.target.id === 'imp') {
      const f = e.target.files[0]; if (!f) return;
      f.text().then(t => { const d = JSON.parse(t), arr = Array.isArray(d) ? d : d.goals; if (!Array.isArray(arr) || arr.some(g => !g || !g.id || !g.title || !g.due)) throw 0; goals = arr; save(); render(); toast(`Imported ${plural(arr.length, 'goal')}`); })
        .catch(() => { $('#serr').textContent = 'That file isn’t a Taaklaro export.'; });
    }
  };
  sheet.oninput = e => { if (e.target.id === 's-id' || e.target.id === 's-list') persist(); };
  sheet.onclick = async e => {
    const b = e.target.closest('[data-s]'); if (!b) return; const a = b.dataset.s;
    if (a === 'connect') { const q = persist(); try { LS.set('tk.syncAfter', 1); await login(q); } catch (x) { $('#serr').textContent = x.message; } }
    if (a === 'syncnow') { persist(); closeSheet(); sync(); }
    if (a === 'logout') { const q = persist(); delete tok[q]; saveTok(); pbox(); toast(`Signed out. Your tasks stay in ${PNAME[q]}.`); }
    if (a === 'copy') { try { await navigator.clipboard.writeText(REDIRECT); toast('Copied'); } catch { toast('Copy failed — select the text instead'); } }
    if (a === 'export') {
      const url = URL.createObjectURL(new Blob([JSON.stringify({ app: 'Taaklaro', exported: new Date().toISOString(), goals }, null, 2)], { type: 'application/json' }));
      const l = document.createElement('a'); l.href = url; l.download = `taaklaro-${ymd(new Date())}.json`; document.body.append(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  };
}
$('#setBtn').addEventListener('click', settings);

/* ================= start ================= */
render(); save();
handleReturn().then(p => {
  if (p) { toast(`Connected to ${PNAME[p.p]}`); LS.del('tk.syncAfter'); render(); sync(); }
  else if (cfg.provider !== 'none') sync({ silent: true });
});
setInterval(chip, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && cfg.provider !== 'none') sync({ silent: true }); });
addEventListener('resize', (() => { let w = innerWidth; return () => { if ((w < 860) !== (innerWidth < 860) && cfg.view === 'board') render(); w = innerWidth; }; })());
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
