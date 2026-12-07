import {dateLabel, dayTotals, days, decimal, duration, inputTime, localDay, money, periodTotals, rate, timeLabel} from './model.js';

const app = document.querySelector('#app');
const status = document.querySelector('#status');
const nav = document.querySelector('#nav');
const refresh = document.querySelector('#refresh');
const editor = document.querySelector('#editor');
const form = document.querySelector('#action');
const CONNECTION = 'shift-happens-connection-v1';
const PENDING = 'shift-happens-pending-v1';
const defaultEndpoint = window.SHIFT_HAPPENS_ENDPOINT || '';
let connection = readLocal(CONNECTION);
let pending = readLocal(PENDING);
let state;
let view = 'shift';
let period = 'week';
let selectedDay;
let editing;
let busy = false;
let warning = '';
let banner = '';

function readLocal(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

function setLocal(key, value) {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, JSON.stringify(value));
}

function escape(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[character]));
}

function endpoint(url) {
  const parsed = new URL(url);
  if (parsed.origin !== 'https://script.google.com' || !/^\/macros\/s\/[\w-]+\/exec$/.test(parsed.pathname)
      || parsed.search || parsed.hash || parsed.username || parsed.password) {
    throw new Error('Enter the deployed Google Apps Script URL ending in /exec.');
  }
  return parsed.href;
}

async function request(payload) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 35000);
  try {
    const response = await fetch(connection.url, {
      method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'follow', signal: abort.signal,
      headers: {'Content-Type': 'text/plain;charset=UTF-8'},
      body: JSON.stringify({...payload, key: connection.key}),
    });
    if (!response.ok) throw new Error('Google Sheets could not be reached. Check the deployment and try again.');
    try { return await response.json(); }
    catch { throw new Error('Google returned a sign-in page. Check that the /exec deployment access is set to Anyone.'); }
  } catch (error) {
    if (error.name === 'AbortError' || error instanceof TypeError) {
      throw new Error('Couldn’t reach the Sheet. Check your connection and try again.');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function load({retry = false} = {}) {
  if (!connection || busy || editor.open) return;
  busy = true;
  warning = '';
  banner = '';
  render();
  let confirmed = false;
  try {
    if (pending && (retry || !pending.blocked)) {
      const response = await request({action: 'write', revision: pending.revision, change: pending.change});
      if (!response.ok) {
        if (response.code === 'conflict' || response.code === 'validation') {
          pending = {...pending, blocked: true, message: response.message};
          setLocal(PENDING, pending);
        }
        if (response.state) state = response.state;
        throw new Error(response.message);
      }
      confirmed = true;
      const deferred = pending.afterCorrection;
      pending = deferred ? {...deferred, message: 'Starting odometer corrected. Review and save your original entry.'} : null;
      setLocal(PENDING, pending);
      if (response.state) state = response.state;
      banner = 'Saved to Google Sheets';
    }
    const fresh = await request({action: 'read'});
    if (!fresh.ok) throw new Error(fresh.message);
    state = fresh.state;
    if (!banner) banner = 'Up to date with Google Sheets';
  } catch (error) {
    if (confirmed) state = undefined;
    warning = confirmed ? 'Saved to Google Sheets. Refresh to load the latest values.' : error.message;
  } finally {
    busy = false;
    render();
  }
}

function render() {
  status.textContent = busy ? (pending ? 'Saving to Google Sheets…' : 'Reading Google Sheets…') : warning || banner;
  status.className = 'status' + (warning ? ' warning' : '');
  refresh.hidden = !connection;
  refresh.disabled = busy;
  nav.hidden = !connection || !state;
  nav.querySelectorAll('button').forEach(button => button.setAttribute('aria-current', button.dataset.view === view ? 'page' : 'false'));

  if (!connection) {
    const configured = !!defaultEndpoint;
    app.innerHTML = `<section class="panel connect">
      <h1>Connect your Sheet</h1>
      <p>Enter the pairing details from your Shift Happens Google Sheet.</p>
      <form id="connect">
        ${configured ? '' : '<label>Apps Script web app URL<input name="url" type="url" autocapitalize="off" required placeholder="https://script.google.com/…/exec"></label>'}
        <label>Pairing code<input name="key" type="password" autocapitalize="off" autocomplete="off" required></label>
        <button class="primary" type="submit">Connect</button>
      </form>
    </section>`;
    return;
  }

  const blockedShift = pending?.blocked && ['progress', 'end', 'end-final'].includes(pending.change.type)
    ? state?.shifts.find(shift => shift.id === pending.change.shiftId && shift.status === 'active') : null;
  const pendingCard = pending ? `<section class="panel pending">
    <h2>${pending.blocked ? 'Entry needs review' : 'Save awaiting confirmation'}</h2>
    <p>${escape(pending.blocked ? pending.message : 'This entry is queued on this phone. Keep this page open until the Sheet confirms it, or reopen the app to retry.')}</p>
    <div class="actions">
      ${pending.blocked ? button('review', 'Review entry') : button('retry', 'Retry save')}
      ${blockedShift ? odometerButton(blockedShift) : ''}
    </div>
  </section>` : '';
  if (!state) {
    app.innerHTML = pendingCard + `<section class="panel"><h1>${busy ? 'Connecting…' : 'Google Sheets connection'}</h1>
      <p>${busy ? 'Loading your shifts.' : 'Refresh to try again.'}</p>
      ${!busy && !pending ? '<button type="button" data-do="disconnect" class="secondary">Change pairing details</button>' : ''}
    </section>`;
    return;
  }
  const body = view === 'history' ? historyView() : view === 'trends' ? trendsView() : shiftView();
  app.innerHTML = pendingCard + (busy || pending ? '<div inert>' + body + '</div>' : body);
}

function button(action, label, style = 'secondary') {
  return `<button type="button" class="${style}" data-do="${action}">${label}</button>`;
}

function odometerButton(shift) {
  return `<button type="button" class="secondary" data-do="correct-start" data-shift="${escape(shift.id)}">Edit starting odometer</button>`;
}

function metrics(totals) {
  return `<p class="metric-label">After vehicle costs · Before taxes</p><div class="rates">
    <div><strong>${money(rate(totals.net, totals.hours))}</strong><span>per hour</span></div>
    <div><strong>${money(rate(totals.net, totals.miles))}</strong><span>per mile</span></div>
  </div>
  <dl class="totals">
    <div><dt>Uber earnings</dt><dd>${money(totals.earned)}</dd></div>
    <div><dt>Estimated vehicle costs</dt><dd>${money(totals.cost)}</dd></div>
    <div><dt>After vehicle costs</dt><dd>${money(totals.net)}</dd></div>
    <div><dt>Time on shift</dt><dd>${duration(totals.hours)}</dd></div>
    <div><dt>Miles driven</dt><dd>${decimal(totals.miles)} mi</dd></div>
  </dl>`;
}

function shiftView() {
  const active = state.shifts.find(shift => shift.status === 'active');
  const day = selectedDay || active?.day || localDay();
  const totals = dayTotals(state, day);
  const activeToday = active?.day === day;
  const isFinal = totals.entry?.status === 'final';
  const title = day === localDay() ? 'Today' : dateLabel(day);
  const otherOpen = days(state).filter(item => item !== day && state.earnings.find(e => e.day === item)?.status !== 'final');
  const label = isFinal ? 'Finalized' : activeToday ? 'On shift' : 'Day open';
  let actions;
  if (isFinal) actions = button('reopen', 'Reopen day');
  else if (activeToday) actions = button('progress', 'Update progress', 'primary') + button('end', 'End shift') + button('end-final', 'End shift &amp; finalize day');
  else {
    actions = (active ? '' : button('start', 'Start shift', 'primary')) + button('earnings', totals.earned === null ? 'Add earnings' : 'Update earnings');
    if (totals.shifts.length) actions += button('final', 'Finalize day');
  }
  return `<section class="panel day">
    <div class="day-title"><div><h1>${title}</h1>${day === localDay() ? '<p>' + dateLabel(day) + '</p>' : ''}</div><span class="tag">${label}</span></div>
    ${metrics(totals)}
    ${totals.asOf ? '<p class="as-of">Time and miles as of ' + timeLabel(totals.asOf) + '. ' + (totals.entry ? 'Earnings updated at ' + timeLabel(totals.entry.updated) + '.' : 'Add Uber earnings to see your rates.') + '</p>' : ''}
    ${activeToday ? `<p class="as-of">Active shift started ${timeLabel(active.start)} · ${money(active.cost)}/mi estimated vehicle cost</p>
      <p class="as-of">Starting odometer <strong>${decimal(active.from)} mi</strong></p>
      ${odometerButton(active)}` : ''}
    <div class="actions">${actions}</div>
    ${activeToday ? '<p class="hint">Waiting for tips or other Uber earnings? Tap End shift to save your time and miles now. Finalize the day when you’ve checked the total in Uber Driver.</p>' : ''}
    ${selectedDay ? '<button type="button" class="quiet return" data-do="current">Back to current day</button>' : ''}
  </section>
  ${totals.shifts.length ? `<section class="panel"><h2>Shifts</h2><ul class="records">${totals.shifts.map(shift =>
    `<li><span>${timeLabel(shift.start)} – ${shift.status === 'active' ? 'In progress' : timeLabel(shift.last)}</span>
    <strong>${decimal(shift.to - shift.from)} mi</strong></li>
    ${shift.status === 'ended' ? `<li><span>Starting odometer <strong>${decimal(shift.from)} mi</strong></span>${odometerButton(shift)}</li>` : ''}`).join('')}</ul></section>` : ''}
  ${otherOpen.length ? `<section class="panel"><h2>Other open days</h2><ul class="records">${otherOpen.map(item =>
    `<li><button type="button" class="row-button" data-day="${item}">${dateLabel(item)} <span>Review</span></button></li>`).join('')}</ul></section>` : ''}`;
}

function historyView() {
  return `<section class="panel"><h1>History</h1>
    <p class="hint">Take-home is after estimated vehicle costs and before taxes.</p>
    ${days(state).length ? `<ul class="records">${days(state).map(day => {
      const total = dayTotals(state, day);
      return `<li><button type="button" class="row-button history-row" data-day="${day}">
        <span>${dateLabel(day)}
          <small>${total.entry?.status === 'final' ? 'Finalized' : 'Open'} · ${decimal(total.miles)} mi · ${duration(total.hours)}</small>
        </span>
        <span class="history-earnings">
          <span><small>Uber total</small><strong>${money(total.earned)}</strong></span>
          <span><small>Take-home</small><strong>${money(total.net)}</strong></span>
        </span>
      </button></li>`;
    }).join('')}</ul>` : '<p>Your days will appear after your first save.</p>'}</section>`;
}

function trendsView() {
  const totals = periodTotals(state, period, localDay());
  return `<section class="panel"><h1>Trends</h1>
    <div class="segments" aria-label="Summary period">
      <button type="button" data-period="week" aria-pressed="${period === 'week'}">This week</button>
      <button type="button" data-period="month" aria-pressed="${period === 'month'}">This month</button>
    </div>
    <p class="as-of">Finalized days from ${dateLabel(totals.start)}${totals.pending ? ' · ' + totals.pending + ' open' : ''}</p>
    ${metrics(totals)}</section>`;
}

const dialogs = {
  start: ['Start shift', 'Start shift'],
  'correct-start': ['Edit starting odometer', 'Save correction'],
  progress: ['Update progress', 'Save update'],
  end: ['End shift', 'End shift'],
  'end-final': ['End shift & finalize day', 'Finalize day'],
  earnings: ['Uber earnings today', 'Save earnings'],
  final: ['Finalize day', 'Finalize day'],
  reopen: ['Reopen day', 'Reopen day'],
};

function openEditor(type, retry, shiftId) {
  const target = state?.shifts.find(shift => shift.id === (shiftId || retry?.shiftId));
  const correctingBlockedEntry = type === 'correct-start' && pending?.blocked && target?.id === pending.change.shiftId;
  if (!state || busy || (pending && !retry && !correctingBlockedEntry)) return;
  if (type === 'correct-start' && !target) return;
  const active = state.shifts.find(shift => shift.status === 'active');
  const day = retry?.day || target?.day || selectedDay || active?.day || localDay();
  const totals = dayTotals(state, day);
  const takesTime = ['start', 'progress', 'end', 'end-final'].includes(type);
  const takesMiles = takesTime || type === 'correct-start';
  const takesEarnings = ['progress', 'end', 'end-final', 'earnings', 'final'].includes(type);
  const needsEarnings = ['end-final', 'earnings', 'final'].includes(type);
  const finalizing = type === 'final' || type === 'end-final';
  const time = retry?.time ? inputTime(new Date(retry.time)) :
    type === 'start' && day !== localDay() ? day + 'T12:00:00' : inputTime();
  const earnings = retry?.amount ?? (needsEarnings ? totals.earned : null);
  editing = {type, day, shiftId: retry?.shiftId || target?.id || active?.id, revision: state.revision,
    afterCorrection: retry ? pending?.afterCorrection : correctingBlockedEntry ? pending : undefined};
  form.innerHTML = `<h2>${escape(dialogs[type][0])}</h2>
    ${retry ? '<p>The Sheet has changed or rejected this entry. Check the values before sending it as a new save.</p>' : ''}
    ${takesMiles ? `<label>${type === 'start' || type === 'correct-start' ? 'Starting' : type === 'progress' ? 'Current' : 'Ending'} odometer
      <input name="odo" type="number" inputmode="decimal" min="0" max="9999999" step="0.1" required value="${escape(retry?.odo ?? (type === 'correct-start' ? target.from : ''))}"></label>` : ''}
    ${takesTime ? `<label>${type === 'start' ? 'Start time' : type === 'progress' ? 'Checkpoint time' : 'End time'}
      <input name="time" type="datetime-local" step="1" required value="${escape(time)}"></label>` : ''}
    ${finalizing ? '<p class="hint">Check the day’s total in Uber Driver, including tips and adjustments that have posted. If anything comes in later, you can reopen this day.</p>' : ''}
    ${type === 'end' ? '<p class="hint">This saves your time and miles and leaves the day open so you can finalize earnings later.</p>' : ''}
    ${takesEarnings ? `<label>${day === localDay() ? 'Uber earnings today' : 'Uber earnings for ' + dateLabel(day)}${needsEarnings ? '' : ' (optional)'}
      <input name="amount" type="number" inputmode="decimal" min="0" max="999999" step="0.01" ${needsEarnings ? 'required' : ''} value="${escape(earnings)}"></label>
      <p class="hint">Use the full total for this date in Uber Driver → Earnings. Previously entered earnings are replaced.${totals.earned === null ? '' : ' Last saved ' + money(totals.earned) + '.'}</p>` : ''}
    ${type === 'reopen' ? '<p>You can update the earnings and finalize this day again.</p>' : ''}
    <p id="form-error" class="warning" role="alert"></p>
    <div class="dialog-actions">
      <button class="quiet" data-do="close" type="button">Cancel</button>
      ${retry ? '<button class="quiet" data-do="discard" type="button">Discard unsaved entry</button>' : ''}
      <button type="submit" class="primary">${dialogs[type][1]}</button>
    </div>`;
  editor.showModal();
}

document.addEventListener('submit', event => {
  event.preventDefault();
  const data = new FormData(event.target);
  if (event.target.id === 'connect') {
    try {
      const settings = {url: endpoint(defaultEndpoint || String(data.get('url')).trim()), key: String(data.get('key')).trim()};
      if (!settings.key) throw new Error('Enter the pairing code.');
      setLocal(CONNECTION, settings);
      connection = settings;
      load();
    } catch (error) {
      warning = error.message;
      status.textContent = warning;
    }
    return;
  }
  if (event.target !== form || !editing) return;
  try {
    const change = {id: crypto.randomUUID(), type: editing.type, day: editing.day, shiftId: editing.shiftId};
    if (data.has('odo')) change.odo = data.get('odo');
    if (data.has('time')) {
      const date = new Date(data.get('time'));
      change.time = date.toISOString();
      if (editing.type === 'start') change.day = localDay(date);
    }
    if (data.has('amount')) change.amount = data.get('amount');
    const save = {change, revision: editing.revision, afterCorrection: editing.afterCorrection};
    setLocal(PENDING, save);
    pending = save;
    if (editing.type === 'start' && selectedDay) selectedDay = change.day;
    editor.close();
    load({retry: true});
  } catch (error) {
    document.querySelector('#form-error').textContent = error.message;
  }
});

document.addEventListener('click', event => {
  const control = event.target.closest('button');
  if (!control || control.disabled) return;
  if (control === refresh) return void load();
  const {day, shift, view: nextView, period: nextPeriod, do: action} = control.dataset;
  if (day) { selectedDay = day; view = 'shift'; return render(); }
  if (nextView) { view = nextView; selectedDay = undefined; return render(); }
  if (nextPeriod) { period = nextPeriod; return render(); }
  if (action === 'current') { selectedDay = undefined; return render(); }
  if (action === 'close') return editor.close();
  if (action === 'retry') return void load({retry: true});
  if (action === 'review') return openEditor(pending.change.type, pending.change);
  if (action === 'discard') {
    pending = pending.afterCorrection || null;
    setLocal(PENDING, pending);
    editor.close();
    return void load();
  }
  if (action === 'disconnect') {
    setLocal(CONNECTION, null);
    connection = null;
    warning = '';
    return render();
  }
  if (Object.hasOwn(dialogs, action)) openEditor(action, undefined, shift);
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') load();
});
window.addEventListener('online', () => load());
window.addEventListener('pageshow', event => { if (event.persisted) load(); });
window.addEventListener('storage', event => {
  if (event.key === PENDING && !busy && !editor.open) {
    pending = readLocal(PENDING);
    load();
  }
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
render();
if (connection) load();
