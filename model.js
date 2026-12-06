export const ZONE = 'America/Indiana/Indianapolis';
const dayFormat = new Intl.DateTimeFormat('en-US', {timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit'});
const moneyFormat = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD'});
const decimalFormat = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2});
export const money = value => value === null ? '—' : moneyFormat.format(value);
export const decimal = value => decimalFormat.format(value);
export const rate = (value, count) => value !== null && count > 0 ? value / count : null;

export function localDay(date = new Date()) {
  const parts = Object.fromEntries(dayFormat.formatToParts(date).map(part => [part.type, part.value]));
  return [parts.year, parts.month, parts.day].join('-');
}

export function dateLabel(day) {
  return new Intl.DateTimeFormat('en-US', {weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'}).format(new Date(day + 'T12:00Z'));
}
export function timeLabel(iso) {
  return new Intl.DateTimeFormat('en-US', {timeZone: ZONE, hour: 'numeric', minute: '2-digit'}).format(new Date(iso));
}
export function inputTime(date = new Date()) {
  const deviceLocal = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return deviceLocal.toISOString().slice(0, 19);
}
export function duration(hours) {
  const minutes = Math.floor(hours * 60 + 1e-8);
  return Math.floor(minutes / 60) + 'h ' + String(minutes % 60).padStart(2, '0') + 'm';
}
export function days(state) {
  return [...new Set([...state.shifts.map(shift => shift.day), ...state.earnings.map(entry => entry.day)])].sort().reverse();
}

export function dayTotals(state, day) {
  const shifts = state.shifts.filter(shift => shift.day === day).sort((a, b) => a.start.localeCompare(b.start));
  const entry = state.earnings.find(item => item.day === day);
  const totals = shifts.reduce((sum, shift) => {
    const miles = shift.to - shift.from;
    sum.miles += miles;
    sum.hours += (Date.parse(shift.last) - Date.parse(shift.start)) / 3600000;
    sum.costCents += Math.round(miles * shift.cost * 100);
    if (!sum.asOf || shift.last > sum.asOf) sum.asOf = shift.last;
    return sum;
  }, {miles: 0, hours: 0, costCents: 0, asOf: null});
  const earned = entry?.amount ?? null;
  const cost = totals.costCents / 100;
  return {...totals, shifts, cost, earned,
    net: earned === null ? null : (Math.round(earned * 100) - totals.costCents) / 100, entry};
}

export function periodStart(day, period) {
  if (period === 'month') return day.slice(0, 7) + '-01';
  const date = new Date(day + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

export function periodTotals(state, period, today) {
  const start = periodStart(today, period);
  const list = days(state).filter(day => day >= start && day <= today).map(day => ({day, ...dayTotals(state, day)}));
  const closed = list.filter(day => day.entry?.status === 'final');
  const totals = closed.reduce((sum, day) => ({
    earnedCents: sum.earnedCents + Math.round(day.earned * 100), costCents: sum.costCents + day.costCents,
    miles: sum.miles + day.miles, hours: sum.hours + day.hours,
  }), {earnedCents: 0, costCents: 0, miles: 0, hours: 0});
  return {...totals, start, list, pending: list.length - closed.length, earned: totals.earnedCents / 100,
    cost: totals.costCents / 100, net: (totals.earnedCents - totals.costCents) / 100};
}
