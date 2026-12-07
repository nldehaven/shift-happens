const TABLES = {
  Shifts: ['ID', 'Day', 'Start time', 'Start odometer', 'Latest time', 'Latest odometer', 'Status', 'Cost per mile', 'Gas per gallon', 'MPG', 'Maintenance per mile', 'Depreciation per mile'],
  Earnings: ['Day', 'Uber earnings today', 'Status', 'Updated at'],
  Settings: ['Setting', 'Value', 'Description'],
  Checkpoints: ['Shift ID', 'Day', 'Time', 'Odometer', 'Uber earnings today'],
  'Save receipts': ['Save ID', 'Saved at'],
};
const INITIAL_SETTINGS = [
  ['Gas per gallon', 3.19, 'Indiana regular gas starting estimate. Update as needed.'],
  ['MPG', 19, 'City estimate for the 2023 Ford Explorer Timberline.'],
  ['Maintenance per mile', 0.12, 'Maintenance, tires, and repairs in dollars.'],
  ['Depreciation per mile', 0.09, 'Estimated resale value lost per extra mile, in dollars.'],
];
const TIME_ZONE = 'America/Indiana/Indianapolis';

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Shift Happens')
    .addItem('Connect this spreadsheet', 'setupShiftHappens').addToUi();
}

function setupShiftHappens() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const properties = PropertiesService.getScriptProperties();
  const existingId = properties.getProperty('SHEET_ID');
  if (existingId && existingId !== book.getId()) throw new Error('This script is already connected to a different spreadsheet.');
  book.setSpreadsheetTimeZone(TIME_ZONE);
  Object.entries(TABLES).forEach(([name, headings]) => {
    const tab = book.getSheetByName(name) || book.insertSheet(name);
    if (tab.getLastRow()) {
      if (JSON.stringify(tab.getRange(1, 1, 1, headings.length).getValues()[0]) !== JSON.stringify(headings)) {
        throw new Error('There is already a tab named ' + name + ' with different headings.');
      }
      return;
    }
    tab.getRange(1, 1, 1, headings.length).setValues([headings]).setFontWeight('bold').setBackground('#143d33').setFontColor('#ffffff');
    tab.setFrozenRows(1);
    tab.autoResizeColumns(1, headings.length);
    if (name === 'Settings') tab.getRange(2, 1, INITIAL_SETTINGS.length, 3).setValues(INITIAL_SETTINGS);
    if (name === 'Save receipts') tab.hideSheet();
  });
  SpreadsheetApp.flush();
  // Also verify the Advanced Sheets service is enabled before deployment.
  Sheets.Spreadsheets.get(book.getId(), {fields: 'spreadsheetId'});
  const key = properties.getProperty('PAIRING_CODE') || Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
  properties.setProperties({SHEET_ID: book.getId(), PAIRING_CODE: key});
  const box = HtmlService.createHtmlOutput(
    '<p>Copy this code and keep it private. George enters it on his phone once.</p>' +
    '<input aria-label="Pairing code" style="width:95%;font:16px monospace" readonly value="' + key +
    '" onclick="this.select()"><p>Click the code to select it, then copy it.</p>'
  ).setWidth(510).setHeight(140);
  SpreadsheetApp.getUi().showModalDialog(box, 'Shift Happens pairing code');
}

function doGet() {
  return json_({ok: false, message: 'Open Shift Happens to connect to this spreadsheet.'});
}

function doPost(event) {
  let lock;
  try {
    const raw = event && event.postData && event.postData.contents;
    if (!raw || raw.length > 10000) throw new Error('Invalid app request.');
    const input = JSON.parse(raw);
    const properties = PropertiesService.getScriptProperties();
    const key = properties.getProperty('PAIRING_CODE');
    if (!key || !sameCode_(input.key, key)) return json_({ok: false, code: 'auth', message: 'The pairing code does not match.'});
    lock = LockService.getScriptLock();
    if (!lock.tryLock(12000)) return json_({ok: false, code: 'busy', message: 'The Sheet is busy. Try again in a moment.'});
    const book = SpreadsheetApp.openById(properties.getProperty('SHEET_ID'));
    const state = readState_(book);
    if (input.action === 'read') return json_({ok: true, state: state});
    const change = input.change;
    if (!change || !/^[a-f0-9-]{36}$/.test(change.id)) throw new Error('Invalid save ID.');
    if (alreadySaved_(book, change.id)) return json_({ok: true, state: state});
    if (input.revision !== state.revision) {
      return json_({ok: false, code: 'conflict', message: 'The Sheet changed since this screen was loaded. Review the latest values before saving again.', state: state});
    }
    const writes = change.type === 'correct-start'
      ? planStartingOdometerCorrection_(book, state, change)
      : planChange_(state, change);
    writes.push({tab: 'Save receipts', values: [change.id, new Date().toISOString()]});
    Sheets.Spreadsheets.batchUpdate({requests: writes.map(write => sheetRequest_(book, write))}, book.getId());
    // The batch includes its receipt, so retrying after a lost response cannot duplicate it.
    return json_({ok: true});
  } catch (error) {
    return json_({ok: false, code: error.userError ? 'validation' : 'server', message: error.userError ? error.message : 'Google Sheets could not complete the request. Check the script setup or retry.'});
  } finally {
    if (lock && lock.hasLock()) lock.releaseLock();
  }
}

function readState_(book) {
  const rows = name => {
    const tab = book.getSheetByName(name);
    const count = tab.getLastRow() - 1;
    return count > 0 ? tab.getRange(2, 1, count, TABLES[name].length).getValues()
      .map((values, index) => ({values: values, row: index + 2}))
      .filter(item => item.values.some(value => value !== '')) : [];
  };
  const ordered = rows('Settings');
  const settings = {};
  INITIAL_SETTINGS.forEach(([key]) => {
    const found = ordered.find(item => item.values[0] === key);
    settings[key] = found ? number_(found.values[1], key, key === 'MPG' ? 0.01 : 0, 1000) : fail_('Missing setting ' + key + '.');
  });
  const shifts = rows('Shifts').map(({values: [id, day, start, from, last, to, status, cost, gas, mpg, maintenance, depreciation], row}) => {
    if (!id || !['active', 'ended'].includes(status)) fail_('Check the ID and Status on Shifts row ' + row + '.');
    const shift = {id: String(id), day: day_(day), start: time_(start), from: number_(from, 'Starting odometer', 0, 9999999),
      last: time_(last), to: number_(to, 'Latest odometer', 0, 9999999), status: status,
      cost: number_(cost, 'Cost per mile', 0, 9999), gas: gas, mpg: mpg, maintenance: maintenance, depreciation: depreciation, row: row};
    if (shift.to < shift.from || shift.last < shift.start) fail_('Check the odometer and time on Shifts row ' + row + '.');
    return shift;
  });
  const earnings = rows('Earnings').map(({values: [day, amount, status, updated], row}) => {
    if (!['open', 'final'].includes(status)) fail_('Check the Status on Earnings row ' + row + '.');
    return {day: day_(day), amount: amount === '' && status === 'open' ? null : number_(amount, 'Uber earnings', 0, 999999),
      status: status, updated: time_(updated), row: row};
  });
  if (new Set(earnings.map(item => item.day)).size !== earnings.length) fail_('Keep one Earnings row per day.');
  if (new Set(shifts.map(shift => shift.id)).size !== shifts.length || shifts.filter(shift => shift.status === 'active').length > 1) {
    fail_('Check for duplicate shift IDs or multiple active shifts.');
  }
  const state = {settings: settings, shifts: shifts, earnings: earnings};
  state.revision = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(state)));
  return state;
}

function planChange_(state, change) {
  const {type, id} = change;
  const day = day_(change.day);
  const active = state.shifts.find(shift => shift.status === 'active');
  const entry = state.earnings.find(item => item.day === day);
  const inDay = state.shifts.filter(shift => shift.day === day);
  const time = ['start', 'progress', 'end', 'end-final'].includes(type) ? time_(change.time) : new Date().toISOString();
  const miles = ['start', 'progress', 'end', 'end-final'].includes(type) ? number_(change.odo, 'Odometer', 0, 9999999) : null;
  const amount = change.amount === '' || change.amount === undefined ? null : number_(change.amount, 'Uber earnings', 0, 999999);
  const writes = [];
  const appendEarnings = (value, status) => {
    writes.push({tab: 'Earnings', row: entry && entry.row, values: [day, value, status, time]});
  };
  if (type === 'reopen') {
    if (!entry || entry.status !== 'final') fail_('This day is already open.');
    appendEarnings(entry.amount, 'open');
    return writes;
  }
  if (entry && entry.status === 'final') fail_('Reopen this day before making changes.');
  if (type === 'start') {
    if (active) fail_('End the active shift before starting another.');
    if (day !== day_(new Date(time))) fail_('The starting time needs to fall on the selected day in Indiana.');
    const latest = state.shifts.reduce((mostRecent, shift) => shift.last > mostRecent ? shift.last : mostRecent, '');
    if (time < latest) fail_('The shift starts before the last saved shift ended.');
    const [gas, mpg, maintenance, depreciation] = INITIAL_SETTINGS.map(([key]) => state.settings[key]);
    const cost = Math.round((gas / mpg + maintenance + depreciation) * 100) / 100;
    writes.push({tab: 'Shifts', values: [id, day, time, miles, time, miles, 'active', cost, gas, mpg, maintenance, depreciation]});
  }
  if (['progress', 'end', 'end-final'].includes(type)) {
    if (!active || active.day !== day || active.id !== change.shiftId) fail_('Refresh to find the active shift.');
    const entryErrors = [];
    if (miles < active.to) {
      entryErrors.push('The entered odometer (' + miles + ' mi) is below the last saved reading (' + active.to + ' mi). Check the full odometer reading.');
    }
    if (time < active.last) {
      const format = "MMM d, yyyy 'at' h:mm:ss a z";
      const entered = Utilities.formatDate(new Date(time), TIME_ZONE, format);
      const saved = Utilities.formatDate(new Date(active.last), TIME_ZONE, format);
      entryErrors.push('The entered time (' + entered + ') is earlier than the last saved time (' + saved + ').');
    }
    if (entryErrors.length) fail_(entryErrors.join(' '));
    const {start, from, cost, gas, mpg, maintenance, depreciation, row} = active;
    writes.push({tab: 'Shifts', row: row, values: [active.id, day, start, from, time, miles, type === 'progress' ? 'active' : 'ended', cost, gas, mpg, maintenance, depreciation]});
    if (type === 'progress') writes.push({tab: 'Checkpoints', values: [active.id, day, time, miles, amount]});
  }
  if (type === 'final' || type === 'end-final') {
    if (!inDay.length || (type === 'final' && active && active.day === day)) fail_('End your shift before finalizing this day.');
    if (amount === null) fail_('Confirm the daily Uber earnings. Enter 0 if you earned nothing.');
    appendEarnings(amount, 'final');
  } else if (type === 'earnings' || (['progress', 'end'].includes(type) && amount !== null)) {
    if (amount === null) fail_('Enter today’s Uber earnings.');
    appendEarnings(amount, 'open');
  }
  if (!writes.length) fail_('Unknown action.');
  return writes;
}

function planStartingOdometerCorrection_(book, state, change) {
  const shift = state.shifts.find(item => item.id === change.shiftId && item.day === change.day);
  if (!shift) fail_('Refresh to find the shift you want to correct.');
  const miles = number_(change.odo, 'Starting odometer', 0, 9999999);
  const checkpoints = book.getSheetByName('Checkpoints');
  const checkpointCount = checkpoints.getLastRow() - 1;
  const hasCheckpoint = checkpointCount > 0 && !!checkpoints.getRange(2, 1, checkpointCount, 1)
    .createTextFinder(shift.id).matchEntireCell(true).findNext();
  const startOnly = shift.status === 'active' && shift.start === shift.last && shift.from === shift.to && !hasCheckpoint;
  if (!startOnly && miles > shift.to) {
    fail_('The starting odometer must be at or below the last saved reading (' + shift.to + ' mi).');
  }
  return [{tab: 'Shifts', row: shift.row, column: 3, values: startOnly ? [miles, shift.last, miles] : [miles]}];
}

function sheetRequest_(book, write) {
  const sheetId = book.getSheetByName(write.tab).getSheetId();
  const values = write.values.map(value => {
    if (value === null || value === '') return {};
    return {userEnteredValue: typeof value === 'number' ? {numberValue: value} : {stringValue: value}};
  });
  const rows = [{values: values}];
  if (!write.row) return {appendCells: {sheetId: sheetId, rows: rows, fields: 'userEnteredValue'}};
  return {updateCells: {start: {sheetId: sheetId, rowIndex: write.row - 1, columnIndex: write.column ?? 0}, rows: rows, fields: 'userEnteredValue'}};
}

function alreadySaved_(book, id) {
  const tab = book.getSheetByName('Save receipts');
  return tab.getLastRow() > 1 && !!tab.getRange(2, 1, tab.getLastRow() - 1, 1).createTextFinder(id).matchEntireCell(true).findNext();
}

function sameCode_(provided, expected) {
  if (typeof provided !== 'string' || provided.length !== expected.length) return false;
  let different = 0;
  for (let index = 0; index < expected.length; index++) different |= provided.charCodeAt(index) ^ expected.charCodeAt(index);
  return different === 0;
}

function time_(input) {
  if (!(input instanceof Date) && (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(input))) fail_('Use an ISO timestamp or a Google Sheets date and time.');
  const date = new Date(input);
  if (!Number.isFinite(date.getTime())) fail_('Check the date and time.');
  return date.toISOString();
}

function day_(input) {
  const day = input instanceof Date ? Utilities.formatDate(input, TIME_ZONE, 'yyyy-MM-dd') : input;
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) fail_('Use YYYY-MM-DD for the day.');
  const parsed = new Date(day + 'T12:00:00Z');
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) fail_('Check the day.');
  return day;
}

function number_(input, label, min, max) {
  const number = (typeof input === 'number' || (typeof input === 'string' && /^\d+(\.\d+)?$/.test(input.trim()))) ? Number(input) : NaN;
  if (!Number.isFinite(number) || number < min || number > max) fail_('Check the value for ' + label + '.');
  return number;
}

function fail_(message) {
  const error = new Error(message);
  error.userError = true;
  throw error;
}

function json_(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}
