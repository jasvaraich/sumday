/**
 * The page: it wires the ledger, the reader and the vault to index.html.
 * The modules it imports hold no DOM code of their own; everything that draws
 * something lives here.
 */

import { parseTransactions, dollarCurrencyForLocale, isChromeLine, normaliseLine, AMOUNT_RE } from './parser.js';
import { dayKey, addDays, weekdayOf, dayKeyOf, dayTotals, monthTotals, weekTotals, incomeShare, expenseShare, periodDays, shareOf, MANUAL_DATE_SOURCE } from './ledger.js';
import { loadLedger, saveLedger, addTransactions, addIncome, removeIncome, addSpread, removeSpread, removeTransaction, setAmounts, addManualTransaction, loadVault, saveVault, forgetVault } from './storage.js';
import { transactionsToTsv, dailyTotalsToTsv, backupToText, readBackup, mergeBackup } from './backup.js';
import { vaultSettings, vaultRead, vaultWrite } from './vault.js';

const els = {
  dayLabel: document.getElementById('day-label'),
  dayToday: document.getElementById('day-today'),
  dayNet: document.getElementById('day-net'),
  dayIncome: document.getElementById('day-income'),
  dayExpense: document.getElementById('day-expense'),
  dayNote: document.getElementById('day-note'),
  monthLabel: document.getElementById('month-label'),
  monthPrev: document.getElementById('month-prev'),
  monthNext: document.getElementById('month-next'),
  calendar: document.getElementById('calendar'),
  dayRows: document.getElementById('day-rows'),
  addOpen: document.getElementById('add-open'),
  incomeOpen: document.getElementById('income-open'),
  addSheet: document.getElementById('add-sheet'),
  addClose: document.getElementById('add-close'),
  addSave: document.getElementById('add-save'),
  addSegments: [...document.querySelectorAll('.segment')],
  addForms: [...document.querySelectorAll('.add-form')],
  weekLabel: document.getElementById('week-label'),
  weekCalendar: document.getElementById('week-calendar'),
  weekPrev: document.getElementById('week-prev'),
  weekNext: document.getElementById('week-next'),
  monthOpen: document.getElementById('month-open'),
  monthSheet: document.getElementById('month-sheet'),
  monthClose: document.getElementById('month-close'),
  expenseForm: document.getElementById('expense-form'),
  expenseAmount: document.getElementById('expense-amount'),
  expenseDay: document.getElementById('expense-day'),
  expenseName: document.getElementById('expense-name'),
  expenseStatus: document.getElementById('expense-status'),
  incomeStatus: document.getElementById('income-status'),
  incomeForm: document.getElementById('income-form'),
  incomeAmount: document.getElementById('income-amount'),
  incomeStart: document.getElementById('income-start'),
  incomeDays: document.getElementById('income-days'),
  incomeName: document.getElementById('income-name'),
  incomeList: document.getElementById('income-list'),
  spreadStart: document.getElementById('spread-start'),
  spreadDays: document.getElementById('spread-days'),
  spreadToggle: document.getElementById('spread-toggle'),
  expensePlain: document.getElementById('expense-plain'),
  expenseSpread: document.getElementById('expense-spread'),
  spreadList: document.getElementById('spread-list'),
  daySpreadNote: document.getElementById('day-spread-note'),
  puck: [...document.querySelectorAll('.puck-option')],
  pick: document.getElementById('pick'),
  file: document.getElementById('file'),
  progress: document.getElementById('progress'),
  bar: document.getElementById('bar'),
  status: document.getElementById('status'),
  storageNote: document.getElementById('storage-note'),
  raw: document.getElementById('raw'),
  rawMeta: document.getElementById('raw-meta'),
  lines: document.getElementById('lines'),
  copy: document.getElementById('copy'),
  copyTransactions: document.getElementById('copy-transactions'),
  copyDays: document.getElementById('copy-days'),
  saveBackup: document.getElementById('save-backup'),
  restoreFile: document.getElementById('restore-file'),
  backupStatus: document.getElementById('backup-status'),
  vaultSetup: document.getElementById('vault-setup'),
  vaultForm: document.getElementById('vault-form'),
  vaultToken: document.getElementById('vault-token'),
  vaultRepository: document.getElementById('vault-repository'),
  vaultConnected: document.getElementById('vault-connected'),
  vaultSaveNow: document.getElementById('vault-save-now'),
  vaultRestore: document.getElementById('vault-restore'),
  vaultForget: document.getElementById('vault-forget'),
  vaultNewToken: document.getElementById('vault-new-token'),
  vaultStatus: document.getElementById('vault-status'),
  undo: document.getElementById('undo'),
  undoText: document.getElementById('undo-text'),
  undoButton: document.getElementById('undo-do'),
  undoDismiss: document.getElementById('undo-close'),
};

// "$" means CAD on a Canadian phone, USD elsewhere.
const DOLLAR_CURRENCY = dollarCurrencyForLocale(navigator.language || 'en-US');

const SYMBOLS = {
  USD: '$', CAD: '$', AUD: '$', NZD: '$', HKD: 'HK$', SGD: 'S$', TWD: 'NT$',
  EUR: '€', GBP: '£', JPY: '\u00A5',
};

const ENGINE_STEPS = {
  'loading tesseract core': 'Loading the text engine…',
  'initializing tesseract': 'Starting the text engine…',
  'loading language traineddata': 'Loading the English model…',
  'loaded language traineddata': 'English model ready…',
  'initializing api': 'Getting ready…',
  'recognizing text': 'Reading the text…',
};

let ledger = loadLedger();
let selected = todayKey();
let view = { year: Number(selected.slice(0, 4)), month: Number(selected.slice(5, 7)) };
let lastLines = [];
let editing = null; // fingerprint of the transaction whose amounts panel is open

// Which period the puck shows, and which half of the expense panel is open.
// Declared here, before the renders that read them, so the App is usable from
// the first paint rather than from wherever these happened to sit in the file.
let spreadPeriod = '';
let addSegment = 'expense';

/** Today, read again on every render: the app can sit open across midnight. */
function todayKey() {
  return dayKey(new Date());
}

/* ---------------------------------------------------------------------- *
 * The day, the month, the rows
 * ---------------------------------------------------------------------- */

function renderAll() {
  renderDay();
  renderWeekStrip();
  renderCalendar();
  renderDayRows();
  renderIncomes();
  renderSpreads();
}

function renderDay() {
  const totals = dayTotals(selected, ledger);

  els.dayLabel.textContent = shortDay(selected);
  els.dayToday.textContent = selected === todayKey() ? 'Today' : '';
  els.dayNote.hidden = ledger.incomes.length === 0;
  els.daySpreadNote.hidden = ledger.spreads.length === 0;

  els.dayNet.textContent = signedAmount(totals.netCents);
  els.dayNet.className = totals.netCents > 0 ? 'day-net up'
    : totals.netCents < 0 ? 'day-net down'
    : 'day-net';

  els.dayIncome.textContent = formatAmount(totals.incomeCents, currency());
  els.dayExpense.textContent = formatAmount(totals.expenseCents, currency());
}

/** One day in the week strip or the month: its number, its net, and what tapping it does. */
function calendarCell(day, today) {
  const cell = document.createElement('button');
  cell.type = 'button';
  cell.className = 'cal-cell';
  if (day.key === today) cell.classList.add('today');
  if (day.key === selected) cell.classList.add('selected');
  if (day.netCents > 0) cell.classList.add('up');
  if (day.netCents < 0) cell.classList.add('down');

  const number = document.createElement('span');
  number.className = 'num';
  number.textContent = String(Number(day.key.slice(8)));

  const net = document.createElement('span');
  net.className = 'net';
  const active = day.incomeCents !== 0 || day.expenseCents !== 0;
  net.textContent = active ? compactAmount(day.netCents) : '';

  cell.append(number, net);
  cell.setAttribute('aria-label', `${longDay(day.key)}, ${signedAmount(day.netCents)}`);
  cell.addEventListener('click', () => { selectDay(day.key); });
  return cell;
}

/** The one day on screen, everywhere at once: the card, the strip and the month. */
function selectDay(key) {
  selected = key;
  els.expenseDay.value = key;
  view = { year: Number(key.slice(0, 4)), month: Number(key.slice(5, 7)) };
  renderDay();
  renderWeekStrip();
  renderCalendar();
  renderDayRows();
  if (els.monthSheet.open) els.monthSheet.close();
}

/** The week around the day on screen, Sunday first. */
function renderWeekStrip() {
  const days = weekTotals(selected, ledger);
  const today = todayKey();
  els.weekLabel.textContent = `${dayMonth(days[0].key)} – ${dayMonth(days[6].key)}`;

  const cells = document.createDocumentFragment();
  for (const day of days) cells.append(calendarCell(day, today));
  els.weekCalendar.textContent = '';
  els.weekCalendar.append(cells);
}

function renderCalendar() {
  const days = monthTotals(view.year, view.month, ledger);
  const today = todayKey();
  const leading = weekdayOf(dayKeyOf(view.year, view.month, 1));
  els.monthLabel.textContent = new Date(view.year, view.month - 1, 1)
    .toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

  const cells = document.createDocumentFragment();
  for (let i = 0; i < leading; i += 1) {
    const blank = document.createElement('span');
    blank.className = 'cal-cell blank';
    cells.append(blank);
  }
  for (const day of days) cells.append(calendarCell(day, today));

  els.calendar.textContent = '';
  els.calendar.append(cells);
}

function renderDayRows() {
  const rows = ledger.transactions.filter((transaction) => transaction.date === selected);

  // A panel stays open only on the day it was opened for.
  if (editing && !rows.some((row) => row.fingerprint === editing)) editing = null;

  els.dayRows.textContent = '';

  if (rows.length === 0) {
    const calm = document.createElement('p');
    calm.className = 'calm';
    calm.textContent = 'Nothing recorded on this day.';
    els.dayRows.append(calm);
    return;
  }

  const list = document.createDocumentFragment();
  for (const row of rows) {
    list.append(transactionElement(row));
    if (editing === row.fingerprint) list.append(amountsEditor(row));
  }
  els.dayRows.append(list);
}

/** One transaction: your part, the full charge when it was shared, and its actions. */
function transactionElement(row) {
  const charged = Math.round(row.amountCents);
  const mine = shareOf(row);
  const read = row.dateSource === MANUAL_DATE_SOURCE ? 'added by hand'
    : row.dateSource ? `read “${row.dateSource}”` : 'no date read';

  const el = document.createElement('div');
  el.className = 'txn';

  const main = document.createElement('div');
  main.className = 'txn-main';

  const name = document.createElement('div');
  name.className = 'txn-name';
  name.textContent = row.merchant || 'No merchant read';

  const meta = document.createElement('div');
  meta.className = 'txn-meta';
  if (mine !== charged) meta.append(`of ${formatAmount(charged, row.currencyCode)} charged · `);

  // Where the date came from is one phrase, so it never breaks across lines.
  const source = document.createElement('span');
  source.className = 'txn-source';
  source.textContent = read;
  meta.append(source);

  main.append(name, meta);

  const amount = document.createElement('div');
  amount.className = 'txn-amount';
  amount.textContent = formatAmount(mine, row.currencyCode);

  const part = document.createElement('button');
  part.type = 'button';
  part.className = 'link-button part-button';
  part.textContent = 'Edit';
  part.setAttribute('aria-expanded', String(editing === row.fingerprint));
  part.setAttribute('aria-label', `Edit what was charged and your part of it, ${row.merchant || 'this transaction'}`);
  part.addEventListener('click', () => {
    editing = editing === row.fingerprint ? null : row.fingerprint;
    renderDayRows();
  });

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'remove';
  remove.textContent = '×';
  remove.setAttribute('aria-label', `Remove ${row.merchant}`);
  remove.addEventListener('click', () => {
    const before = snapshot(ledger);
    ledger = removeTransaction(ledger, row.fingerprint);
    persist('Removed.');
    offerUndo(before, `Removed ${row.merchant || 'a row'} · ${formatAmount(mine, row.currencyCode)}`);
    renderAll();
  });

  el.append(main, amount, part, remove);
  return el;
}

/** The panel under a transaction: what was charged, and your part of it. */
function amountsEditor(row) {
  const currency = row.currencyCode;

  const panel = document.createElement('div');
  panel.className = 'share-editor';

  const summary = document.createElement('p');
  summary.className = 'share-summary';
  summary.textContent = 'Change what was charged, or your part of it. A part of 0 means you paid for someone else entirely.';

  const amountInput = document.createElement('input');
  amountInput.type = 'text';
  amountInput.inputMode = 'decimal';
  amountInput.autocomplete = 'off';
  amountInput.className = 'share-input';
  amountInput.value = textFromCents(row.amountCents);
  amountInput.setAttribute('aria-label', 'What was charged');

  const partInput = document.createElement('input');
  partInput.type = 'text';
  partInput.inputMode = 'decimal';
  partInput.autocomplete = 'off';
  partInput.className = 'share-input';
  partInput.value = textFromCents(shareOf(row));
  partInput.setAttribute('aria-label', 'Your part');

  const others = document.createElement('p');
  others.className = 'share-others';

  const update = () => {
    const total = centsFromText(amountInput.value);
    const mine = centsFromText(partInput.value);
    others.textContent = isShare(mine, total)
      ? `Someone else's part: ${formatAmount(total - mine, currency)}`
      : '';
  };
  amountInput.addEventListener('input', update);
  partInput.addEventListener('input', update);

  const half = document.createElement('button');
  half.type = 'button';
  half.className = 'share-chip';
  half.textContent = 'Half';
  half.addEventListener('click', () => {
    const total = centsFromText(amountInput.value);
    if (!Number.isInteger(total) || total <= 0) return;
    partInput.value = textFromCents(total / 2);
    update();
  });

  const whole = document.createElement('button');
  whole.type = 'button';
  whole.className = 'share-chip';
  whole.textContent = 'Whole';
  whole.addEventListener('click', () => {
    const total = centsFromText(amountInput.value);
    if (!Number.isInteger(total) || total <= 0) return;
    partInput.value = textFromCents(total);
    update();
  });

  const chargeRow = document.createElement('div');
  chargeRow.className = 'share-row';
  const chargeCaption = document.createElement('span');
  chargeCaption.className = 'field-caption';
  chargeCaption.textContent = 'Charged';
  chargeRow.append(chargeCaption, amountInput);

  const partRow = document.createElement('div');
  partRow.className = 'share-row';
  const partCaption = document.createElement('span');
  partCaption.className = 'field-caption';
  partCaption.textContent = 'Your part';
  partRow.append(partCaption, partInput, half, whole);

  const note = document.createElement('p');
  note.className = 'share-note';

  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'save-share';
  save.textContent = 'Save';
  save.addEventListener('click', () => {
    const total = centsFromText(amountInput.value);
    const mine = centsFromText(partInput.value);

    if (!Number.isInteger(total) || total <= 0) {
      note.textContent = 'Enter what was charged, with at most two decimals.';
      return;
    }
    if (!isShare(mine, total)) {
      note.textContent = `Enter your part from 0 to ${formatAmount(total, currency)}, with at most two decimals.`;
      return;
    }

    const before = snapshot(ledger);
    ledger = setAmounts(ledger, row.fingerprint, total, mine);
    if (!commit()) {
      note.textContent = 'This browser would not save the amounts. Nothing is being kept on this device.';
      return;
    }
    editing = null;
    offerUndo(before, 'Amounts changed');
    renderAll();
  });

  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'link-button';
  cancel.textContent = 'Cancel';
  cancel.addEventListener('click', () => {
    editing = null;
    renderDayRows();
  });

  const actions = document.createElement('div');
  actions.className = 'share-row';
  actions.append(save, cancel);

  panel.append(summary, chargeRow, partRow, others, actions, note);
  update();
  return panel;
}

function renderIncomes() {
  els.incomeList.textContent = '';

  if (ledger.incomes.length === 0) {
    const calm = document.createElement('li');
    calm.className = 'calm';
    calm.textContent = 'No income yet. Add the cheque you get, and the days it has to cover.';
    els.incomeList.append(calm);
    return;
  }

  const list = document.createDocumentFragment();
  for (const income of ledger.incomes) {
    const el = document.createElement('li');

    const main = document.createElement('div');
    main.className = 'income-main';

    const name = document.createElement('div');
    name.className = 'income-name';
    name.textContent = income.label || 'Income';

    const meta = document.createElement('div');
    meta.className = 'income-meta';
    const last = addDays(income.startsOn, income.coversDays - 1);
    meta.textContent = `${formatAmount(income.amountCents, currency())} from ${shortDay(income.startsOn)} to ${shortDay(last)}`;

    main.append(name, meta);

    const share = document.createElement('div');
    share.className = 'income-share';
    share.textContent = `${formatAmount(incomeShare(income, income.startsOn), currency())}/day`;

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove';
    remove.textContent = '×';
    remove.setAttribute('aria-label', 'Remove this income');
    remove.addEventListener('click', () => {
      const before = snapshot(ledger);
      ledger = removeIncome(ledger, income.id);
      persist('Income removed.');
      offerUndo(before, `Removed ${income.label || 'income'} · ${formatAmount(income.amountCents, currency())}`);
      renderAll();
    });

    el.append(main, share, remove);
    list.append(el);
  }
  els.incomeList.append(list);
}

/** The expenses that cover a run of days, with the slice each day carries. */
function renderSpreads() {
  els.spreadList.textContent = '';

  if (ledger.spreads.length === 0) {
    const calm = document.createElement('li');
    calm.className = 'calm';
    calm.textContent = 'Nothing spread yet. Rent entered once lands on every day it covers.';
    els.spreadList.append(calm);
    return;
  }

  const list = document.createDocumentFragment();
  for (const spread of ledger.spreads) {
    const el = document.createElement('li');

    const main = document.createElement('div');
    main.className = 'income-main';

    const name = document.createElement('div');
    name.className = 'income-name';
    name.textContent = spread.label || 'Spread expense';

    const meta = document.createElement('div');
    meta.className = 'income-meta';
    const last = addDays(spread.startsOn, spread.coversDays - 1);
    meta.textContent = `${formatAmount(spread.amountCents, currency())} from ${shortDay(spread.startsOn)} to ${shortDay(last)}`;

    main.append(name, meta);

    const share = document.createElement('div');
    share.className = 'income-share';
    share.textContent = `${formatAmount(expenseShare(spread, spread.startsOn), currency())}/day`;

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove';
    remove.textContent = '×';
    remove.setAttribute('aria-label', 'Remove this spread expense');
    remove.addEventListener('click', () => {
      const before = snapshot(ledger);
      ledger = removeSpread(ledger, spread.id);
      persist('Spread expense removed.');
      offerUndo(
        before,
        `Removed ${spread.label || 'a spread expense'} · ${formatAmount(spread.amountCents, currency())}`,
      );
      renderAll();
    });

    el.append(main, share, remove);
    list.append(el);
  }
  els.spreadList.append(list);
}

els.weekPrev.addEventListener('click', () => { selectDay(addDays(selected, -7)); });
els.weekNext.addEventListener('click', () => { selectDay(addDays(selected, 7)); });

els.monthOpen.addEventListener('click', () => {
  renderCalendar();
  els.monthSheet.showModal();
});

els.monthClose.addEventListener('click', () => { els.monthSheet.close(); });

/* ---------------------------------------------------------------------- *
 * The Add sheet
 * ---------------------------------------------------------------------- */

const ADD_LABELS = { expense: 'Add expense', income: 'Add income', spread: 'Spread it' };

function renderAdd() {
  for (const button of els.addSegments) {
    const active = button.dataset.add === addSegment;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', String(active));
  }
  for (const form of els.addForms) form.hidden = form.dataset.panel !== addSegment;
  els.addSave.setAttribute('form', `${addSegment}-form`);
  renderSpreadMode();
}

/**
 * The switch inside the expense panel: one set of fields or the other, the
 * hidden ones losing their requirement so they cannot block Save, and the
 * label on the Save button.
 */
function renderSpreadMode() {
  const spreading = els.spreadToggle.checked;

  els.expensePlain.hidden = spreading;
  els.expenseSpread.hidden = !spreading;
  els.expenseDay.required = !spreading;
  els.spreadDays.required = spreading;
  els.spreadStart.required = spreading;
  els.expenseName.placeholder = spreading ? 'Rent' : 'Coffee';

  els.addSave.textContent = addSegment === 'expense'
    ? (spreading ? ADD_LABELS.spread : ADD_LABELS.expense)
    : ADD_LABELS[addSegment];
}

function openAdd(segment) {
  addSegment = segment;
  els.spreadToggle.checked = false;
  renderAdd();
  setExpenseStatus('', '');
  setIncomeStatus('');
  if (segment === 'expense') {
    els.expenseDay.value = selected;
    els.spreadStart.value = selected;
  }
  if (!els.addSheet.open) els.addSheet.showModal();
  focusSegment();
}

function closeAdd() {
  if (els.addSheet.open) els.addSheet.close();
}

/** The amount field of the open segment, so the keypad comes up at once. */
function focusSegment() {
  const field = addSegment === 'income' ? els.incomeAmount : els.expenseAmount;
  field.focus();
}

for (const button of els.addSegments) {
  button.addEventListener('click', () => { openAdd(button.dataset.add); });
}

els.addOpen.addEventListener('click', () => { openAdd('expense'); });
els.incomeOpen.addEventListener('click', () => { openAdd('income'); });
els.addClose.addEventListener('click', () => { closeAdd(); });

els.monthPrev.addEventListener('click', () => {
  view = view.month === 1 ? { year: view.year - 1, month: 12 } : { year: view.year, month: view.month - 1 };
  renderCalendar();
});

els.monthNext.addEventListener('click', () => {
  view = view.month === 12 ? { year: view.year + 1, month: 1 } : { year: view.year, month: view.month + 1 };
  renderCalendar();
});

/* ---------------------------------------------------------------------- *
 * Income
 * ---------------------------------------------------------------------- */

els.incomeStart.value = todayKey();

function setIncomeStatus(text, tone) {
  els.incomeStatus.textContent = text;
  if (tone) els.incomeStatus.dataset.tone = tone;
  else delete els.incomeStatus.dataset.tone;
}

els.incomeForm.addEventListener('submit', (event) => {
  event.preventDefault();

  const amountCents = amountFromInput(els.incomeAmount.value);
  const startsOn = els.incomeStart.value;
  const coversDays = Number(els.incomeDays.value);

  if (!Number.isFinite(amountCents) || amountCents <= 0) {
    setIncomeStatus('Enter an amount, for example 1400.00.', 'error');
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn)) {
    setIncomeStatus('Pick the day the money arrives.', 'error');
    return;
  }

  const result = addIncome(ledger, {
    amountCents,
    startsOn,
    coversDays: Number.isFinite(coversDays) && coversDays > 0 ? coversDays : 1,
    label: els.incomeName.value,
  });
  ledger = result.ledger;
  const saved = commit();

  selected = startsOn;
  view = { year: Number(startsOn.slice(0, 4)), month: Number(startsOn.slice(5, 7)) };
  renderAll();

  els.incomeForm.reset();
  els.incomeStart.value = todayKey();
  els.incomeDays.value = '14';

  if (!saved) {
    setIncomeStatus('This browser would not save the income. Nothing is being kept on this device.', 'error');
    return;
  }
  setIncomeStatus(`${formatAmount(amountCents, currency())} over ${result.income.coversDays} days.`, 'done');
  closeAdd();
});

/* ---------------------------------------------------------------------- *
 * An expense spread over the days it covers
 * ---------------------------------------------------------------------- */

/** The days the chosen period covers from the day in the From field, or 0. */
function daysForPeriod() {
  const startsOn = els.spreadStart.value;
  if (!spreadPeriod || !/^\d{4}-\d{2}-\d{2}$/.test(startsOn)) return 0;
  return periodDays(startsOn, spreadPeriod);
}

function renderPuck() {
  for (const button of els.puck) {
    const active = button.dataset.period === spreadPeriod;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  const days = daysForPeriod();
  if (days > 0) els.spreadDays.value = String(days);
}

for (const button of els.puck) {
  button.addEventListener('click', () => {
    // Tapping the chosen one again lets the days field be typed freely.
    spreadPeriod = button.dataset.period === spreadPeriod ? '' : button.dataset.period;
    renderPuck();
  });
}

// A month is as long as the month it starts in, so changing the day changes it.
els.spreadStart.addEventListener('change', renderPuck);

// Typing a number of days is the same as picking none of the three.
els.spreadDays.addEventListener('input', () => {
  if (spreadPeriod && Number(els.spreadDays.value) !== daysForPeriod()) {
    spreadPeriod = '';
    renderPuck();
  }
});

/* ---------------------------------------------------------------------- *
 * An expense typed in by hand, or spread over the days it covers
 * ---------------------------------------------------------------------- */

els.expenseDay.value = todayKey();

function setExpenseStatus(text, tone) {
  els.expenseStatus.textContent = text;
  if (tone) els.expenseStatus.dataset.tone = tone;
  else delete els.expenseStatus.dataset.tone;
}

/** The panel back to its plain self, on `day`, with the spread switch off. */
function resetExpenseForm(day) {
  els.expenseForm.reset();
  els.expenseDay.value = day;
  els.spreadStart.value = day;
  els.spreadDays.value = '30';
  spreadPeriod = '';
  renderPuck();
  els.spreadToggle.checked = false;
  renderSpreadMode();
}

els.spreadToggle.addEventListener('change', renderSpreadMode);

els.expenseForm.addEventListener('submit', (event) => {
  event.preventDefault();

  const amountCents = centsFromText(els.expenseAmount.value);
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    setExpenseStatus('Enter an amount, for example 12.50.', 'error');
    return;
  }

  if (els.spreadToggle.checked) {
    saveSpreadExpense(amountCents);
    return;
  }

  const date = els.expenseDay.value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    setExpenseStatus('Pick the day it happened.', 'error');
    return;
  }

  const result = addManualTransaction(ledger, {
    amountCents,
    date,
    merchant: els.expenseName.value,
    currencyCode: 'CAD',
  });
  ledger = result.ledger;
  const saved = commit();

  selected = date;
  view = { year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) };
  renderAll();
  resetExpenseForm(date);

  if (!saved) {
    setExpenseStatus('This browser would not save the expense. Nothing is being kept on this device.', 'error');
    return;
  }
  setExpenseStatus(
    `${result.transaction.merchant} · ${formatAmount(amountCents, 'CAD')} on ${shortDay(date)}.`,
    'done',
  );
  closeAdd();
});

/** The same panel, saved as an expense that covers a span of days. */
function saveSpreadExpense(amountCents) {
  const startsOn = els.spreadStart.value;
  const coversDays = Number(els.spreadDays.value);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn)) {
    setExpenseStatus('Pick the first day it covers.', 'error');
    return;
  }

  const result = addSpread(ledger, {
    amountCents,
    startsOn,
    coversDays: Number.isFinite(coversDays) && coversDays > 0 ? coversDays : 1,
    label: els.expenseName.value,
  });
  ledger = result.ledger;
  const saved = commit();

  selected = startsOn;
  view = { year: Number(startsOn.slice(0, 4)), month: Number(startsOn.slice(5, 7)) };
  renderAll();
  resetExpenseForm(startsOn);

  if (!saved) {
    setExpenseStatus('This browser would not save the expense. Nothing is being kept on this device.', 'error');
    return;
  }
  setExpenseStatus(`${formatAmount(amountCents, currency())} over ${result.spread.coversDays} days.`, 'done');
  closeAdd();
}

/* ---------------------------------------------------------------------- *
 * Import
 * ---------------------------------------------------------------------- */

els.file.addEventListener('change', () => {
  const file = els.file.files && els.file.files[0];
  els.file.value = '';
  if (file) readScreenshot(file);
});

async function readScreenshot(file) {
  if (typeof Tesseract === 'undefined') {
    setStatus('The text engine could not load. Check the connection and reload the page.', 'error');
    return;
  }

  els.pick.classList.add('is-busy');
  els.raw.hidden = true;
  setStatus('Reading the screenshot on this device…', '');
  setProgress(0);

  const startedAt = performance.now();
  try {
    const prepared = await prepareImage(file);
    const { data } = await Tesseract.recognize(prepared.image, 'eng', { logger: onEngineStep });
    const seconds = (performance.now() - startedAt) / 1000;
    const lines = ocrLines(data);
    const referenceDate = new Date();
    const rows = parseTransactions(lines, referenceDate, { dollarCurrency: DOLLAR_CURRENCY });

    const result = addTransactions(ledger, rows);
    ledger = result.ledger;
    const saved = commit();

    if (result.added.length > 0) {
      const newest = result.added.map((row) => row.date).filter(Boolean).sort().pop();
      if (newest) {
        selected = newest;
        view = { year: Number(newest.slice(0, 4)), month: Number(newest.slice(5, 7)) };
      }
    }

    renderAll();
    renderRaw(lines, result.added, prepared.inverted);

    const parts = [`Read ${rows.length} row${rows.length === 1 ? '' : 's'}`];
    if (result.added.length > 0) parts.push(`${result.added.length} new`);
    if (result.skipped > 0) parts.push(`${result.skipped} already recorded`);
    parts.push(`${seconds.toFixed(1)} s`);

    if (!saved) {
      setStatus('This browser would not save the rows. Nothing is being kept on this device.', 'error');
    } else {
      setStatus(parts.join(' · '), result.added.length > 0 ? 'done' : '');
    }
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    setStatus(`The reader stopped: ${message}`, 'error');
  } finally {
    els.pick.classList.remove('is-busy');
    els.progress.hidden = true;
  }
}

function onEngineStep(event) {
  if (!event) return;
  const label = ENGINE_STEPS[event.status];
  if (label) setStatus(label, '');
  if (typeof event.progress === 'number') setProgress(event.progress);
}

function setStatus(text, tone) {
  els.status.textContent = text;
  if (tone) els.status.dataset.tone = tone;
  else delete els.status.dataset.tone;
}

function setProgress(fraction) {
  const clamped = Math.max(0, Math.min(1, fraction || 0));
  els.progress.hidden = false;
  els.bar.style.width = `${Math.round(clamped * 100)}%`;
}

/** Save, and say so on screen when the device refuses to keep it. */
function persist(message) {
  if (commit()) {
    if (message) setStatus(message, 'done');
    return true;
  }
  setStatus('This browser would not save. Nothing is being kept on this device.', 'error');
  return false;
}

/**
 * Hand the reader the picture it expects. Your Wallet card is light text on
 * a near-black background, while Tesseract is trained on dark text on light
 * paper, so a dark image is inverted here before it is read — the browser
 * should not be judged on a handicap Apple Vision never had. Very wide
 * images are capped so a phone can finish in reasonable time.
 */
const OCR_MAX_WIDTH = 1400;

async function prepareImage(file) {
  const source = await loadImageSource(file);
  const scale = Math.min(1, OCR_MAX_WIDTH / source.width);

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));

  const context = canvas.getContext('2d');
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  if (typeof source.close === 'function') source.close();

  const frame = context.getImageData(0, 0, canvas.width, canvas.height);
  const pixels = frame.data;
  let sum = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    sum += 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
  }
  const inverted = sum / (pixels.length / 4) < 128;

  if (inverted) {
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = 255 - pixels[i];
      pixels[i + 1] = 255 - pixels[i + 1];
      pixels[i + 2] = 255 - pixels[i + 2];
    }
    context.putImageData(frame, 0, 0);
  }

  return { image: canvas, inverted };
}

async function loadImageSource(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file);
    } catch (error) {
      // Fall through to an <img>, which also decodes formats this may not.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The reader's lines, trimmed and without blanks, in the reader's own order. */
function ocrLines(data) {
  const raw = Array.isArray(data.lines) && data.lines.length
    ? data.lines.map((line) => (line && typeof line.text === 'string' ? line.text : ''))
    : String(data.text || '').split('\n');
  return raw.map(normaliseLine).filter((line) => line.length > 0);
}

/* ---------------------------------------------------------------------- *
 * What was read
 * ---------------------------------------------------------------------- */

function renderRaw(lines, added, inverted) {
  lastLines = lines;

  const list = document.createDocumentFragment();
  const dates = added.map((row) => row.dateSource).filter(Boolean);
  lines.forEach((line, index) => list.append(lineElement(line, index, dates)));

  els.lines.textContent = '';
  els.lines.append(list);

  const parts = [`${lines.length} line${lines.length === 1 ? '' : 's'}`];
  if (inverted) parts.push('light-on-dark image inverted for the reader');
  parts.push('“amount” anchored a row, “date” gave its date, “dropped” is chrome');
  els.rawMeta.textContent = parts.join(' · ');
  els.raw.hidden = lines.length === 0;
}

function lineElement(line, index, dates) {
  const el = document.createElement('li');
  let tag = '';

  if (isChromeLine(line)) {
    el.className = 'dropped';
    tag = 'dropped';
  } else if (AMOUNT_RE.test(line)) {
    el.className = 'amount';
    tag = 'amount';
  } else if (dates.some((source) => line.includes(source))) {
    el.className = 'date';
    tag = 'date';
  }

  const number = document.createElement('span');
  number.className = 'n';
  number.textContent = String(index + 1);

  const text = document.createElement('span');
  text.className = 't';
  text.textContent = line;

  el.append(number, text);

  if (tag) {
    const badge = document.createElement('span');
    badge.className = 'tag';
    badge.textContent = tag;
    el.append(badge);
  }
  return el;
}

if (!navigator.clipboard || !navigator.clipboard.writeText) els.copy.hidden = true;

els.copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(lastLines.join('\n'));
    setStatus('Lines copied — paste them here and I can see exactly what the browser read.', 'done');
  } catch (error) {
    setStatus('Could not copy the lines.', 'error');
  }
});

/* ---------------------------------------------------------------------- *
 * Undo
 * ---------------------------------------------------------------------- */

// One step back, held in memory only: the ledger as it stood before the last
// removal or amount change. A reload ends it, and a second change replaces it.
let undo = null;

function snapshot(current) {
  return JSON.parse(JSON.stringify(current));
}

function offerUndo(before, message) {
  undo = { ledger: before, message };
  renderUndo();
  // It sits in the day's card, so removing an income further down still brings
  // it into view rather than leaving it unseen above.
  els.undo.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function renderUndo() {
  els.undo.hidden = !undo;
  if (!undo) return;
  els.undoText.textContent = undo.message;
  els.undoButton.hidden = !undo.ledger;
}

els.undoButton.addEventListener('click', () => {
  if (!undo || !undo.ledger) return;

  const restored = undo.ledger;
  ledger = restored;
  editing = null;
  const saved = commit();
  undo = saved
    ? null
    : { ledger: null, message: 'This browser would not save the undo. Nothing is being kept on this device.' };
  renderUndo();
  renderAll();
});

els.undoDismiss.addEventListener('click', () => {
  undo = null;
  renderUndo();
});

/* ---------------------------------------------------------------------- *
 * Backup
 * ---------------------------------------------------------------------- */

function setBackupStatus(text, tone) {
  els.backupStatus.textContent = text;
  if (tone) els.backupStatus.dataset.tone = tone;
  else delete els.backupStatus.dataset.tone;
}

/** "Restored 5 transactions, 1 income and 2 spread expenses, 3 already here." */
function restoredMessage(result) {
  const skipped = result.skippedTransactions + result.skippedIncomes + result.skippedSpreads;
  const incomes = `${result.addedIncomes} income${result.addedIncomes === 1 ? '' : 's'}`;
  const spreads = `${result.addedSpreads} spread expense${result.addedSpreads === 1 ? '' : 's'}`;
  return `Restored ${result.addedTransactions} transaction${result.addedTransactions === 1 ? '' : 's'}, `
    + `${incomes} and ${spreads}`
    + `${skipped ? `, ${skipped} already here` : ''}.`;
}

const canCopy = Boolean(navigator.clipboard && navigator.clipboard.writeText);
if (!canCopy) {
  els.copyTransactions.disabled = true;
  els.copyDays.disabled = true;
}

async function copyForSheet(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    setBackupStatus(done, 'done');
  } catch (error) {
    setBackupStatus('Could not copy to the clipboard.', 'error');
  }
}

els.copyTransactions.addEventListener('click', () => {
  const count = ledger.transactions.length;
  if (count === 0) {
    setBackupStatus('No transactions to copy yet.', '');
    return;
  }
  copyForSheet(
    transactionsToTsv(ledger.transactions),
    `Copied ${count} transaction${count === 1 ? '' : 's'} — paste into a sheet.`,
  );
});

els.copyDays.addEventListener('click', () => {
  if (ledger.transactions.length === 0 && ledger.incomes.length === 0) {
    setBackupStatus('Nothing to copy yet.', '');
    return;
  }
  copyForSheet(dailyTotalsToTsv(ledger), 'Copied the daily totals — paste into a sheet.');
});

els.saveBackup.addEventListener('click', () => {
  const blob = new Blob([backupToText(ledger, new Date())], { type: 'application/json' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = `sumday-backup-${todayKey()}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);

  setBackupStatus('Saved. Keep it somewhere other than this phone.', 'done');
});

els.restoreFile.addEventListener('change', async () => {
  const file = els.restoreFile.files && els.restoreFile.files[0];
  els.restoreFile.value = '';
  if (!file) return;

  try {
    const incoming = readBackup(await file.text());
    const result = mergeBackup(ledger, incoming);
    ledger = result.ledger;

    if (!commit()) {
      setBackupStatus('This browser would not save the restore. Nothing is being kept on this device.', 'error');
      return;
    }
    renderAll();

    setBackupStatus(restoredMessage(result), 'done');
  } catch (error) {
    setBackupStatus(error && error.message ? error.message : 'Could not read that file.', 'error');
  }
});

/* ---------------------------------------------------------------------- *
 * Vault
 * ---------------------------------------------------------------------- */

const VAULT_PUSH_DELAY = 2000;

let vault = loadVault();
let vaultFormOpen = false;
let vaultTimer = 0;
let vaultBusy = false;
let vaultAgain = false;

/**
 * Write the ledger to this device, then queue a copy to the vault. Returns
 * false when the browser refused to keep it, so the caller can say so.
 */
function commit() {
  const saved = saveLedger(ledger);
  if (saved) scheduleVaultPush();
  return saved;
}

function setVaultStatus(text, tone) {
  els.vaultStatus.textContent = text;
  if (tone) els.vaultStatus.dataset.tone = tone;
  else delete els.vaultStatus.dataset.tone;
}

function renderVault() {
  const connected = Boolean(vault);
  els.vaultConnected.hidden = !connected || vaultFormOpen;
  els.vaultSetup.hidden = connected && !vaultFormOpen;
  els.vaultSetup.textContent = vaultFormOpen ? 'Cancel' : 'Set up the vault';
  els.vaultForm.hidden = !vaultFormOpen;
}

/** Save a couple of seconds after the last change, so a burst is one write. */
function scheduleVaultPush() {
  if (!vault) return;
  window.clearTimeout(vaultTimer);
  vaultTimer = window.setTimeout(() => { pushVault(); }, VAULT_PUSH_DELAY);
}

async function pushVault() {
  window.clearTimeout(vaultTimer);
  if (!vault) return;
  if (vaultBusy) {
    vaultAgain = true;
    return;
  }

  // An empty phone must never overwrite a vault that holds a ledger.
  if (isLedgerEmpty() && vault.lastSavedAt) {
    setVaultStatus('This phone has no ledger, but the vault holds one. Tap Restore to bring it back.', 'error');
    return;
  }

  vaultBusy = true;
  setVaultStatus('Saving to the vault…', '');
  try {
    const backup = JSON.parse(backupToText(ledger, new Date()));
    const result = await vaultWrite(vault, backup);
    vault = { ...vault, lastSavedAt: result.savedAt };
    saveVault(vault);
    setVaultStatus(`Saved to the vault · ${timeAgo(result.savedAt)}`, 'done');
  } catch (error) {
    setVaultStatus(`${messageOf(error)} Your numbers are still on this phone.`, 'error');
  } finally {
    vaultBusy = false;
    if (vaultAgain) {
      vaultAgain = false;
      scheduleVaultPush();
    }
  }
}

function isLedgerEmpty() {
  return ledger.transactions.length === 0
    && ledger.incomes.length === 0
    && ledger.spreads.length === 0;
}

async function restoreFromVault() {
  if (!vault) return;
  setVaultStatus('Reading the vault…', '');
  try {
    const found = await vaultRead(vault);
    if (!found.exists || !found.text.trim()) {
      setVaultStatus('The vault has no ledger in it yet.', '');
      return;
    }

    const result = mergeBackup(ledger, readBackup(found.text));
    ledger = result.ledger;
    if (!commit()) {
      setVaultStatus('This browser would not save the restore. Nothing is being kept on this device.', 'error');
      return;
    }
    renderAll();

    setVaultStatus(restoredMessage(result), 'done');
  } catch (error) {
    setVaultStatus(messageOf(error), 'error');
  }
}

els.vaultSetup.addEventListener('click', () => {
  vaultFormOpen = !vaultFormOpen;
  renderVault();
  if (vaultFormOpen) {
    if (vault) els.vaultRepository.value = `${vault.owner}/${vault.repo}`;
    els.vaultToken.focus();
  } else {
    setVaultStatus('', '');
  }
});

els.vaultNewToken.addEventListener('click', () => {
  vaultFormOpen = true;
  els.vaultRepository.value = vault ? `${vault.owner}/${vault.repo}` : '';
  els.vaultToken.value = '';
  renderVault();
  els.vaultToken.focus();
  setVaultStatus('Paste a new token. The copy in the repository is not touched.', '');
});

els.vaultForm.addEventListener('submit', async (event) => {
  event.preventDefault();

  let settings;
  try {
    settings = vaultSettings({ token: els.vaultToken.value, repository: els.vaultRepository.value });
  } catch (error) {
    setVaultStatus(messageOf(error), 'error');
    return;
  }

  setVaultStatus('Checking the vault…', '');
  try {
    const found = await vaultRead(settings);
    if (!saveVault(settings)) {
      setVaultStatus('This browser would not keep the token. Nothing is being kept on this device.', 'error');
      return;
    }

    // A new token for the same repository keeps what we know about the last
    // save, so an empty phone still cannot overwrite a vault that holds one.
    const samePlace = Boolean(vault) && vault.owner === settings.owner && vault.repo === settings.repo;
    vault = { ...settings, lastSavedAt: samePlace ? vault.lastSavedAt : '' };
    vaultFormOpen = false;
    els.vaultToken.value = '';
    renderVault();

    if (found.exists) {
      setVaultStatus(
        'Vault connected. It already holds a ledger — tap Restore to bring it here; otherwise this phone’s ledger replaces it on the next change.',
        'done',
      );
    } else {
      setVaultStatus('Vault connected. Your ledger is saved a moment after every change.', 'done');
    }
    scheduleVaultPush();
  } catch (error) {
    setVaultStatus(messageOf(error), 'error');
  }
});

els.vaultSaveNow.addEventListener('click', () => { pushVault(); });

els.vaultRestore.addEventListener('click', () => { restoreFromVault(); });

els.vaultForget.addEventListener('click', () => {
  forgetVault();
  vault = null;
  vaultFormOpen = false;
  renderVault();
  setVaultStatus('Forgotten on this phone. The copy on GitHub is untouched.', '');
});

/* ---------------------------------------------------------------------- *
 * Formatting
 * ---------------------------------------------------------------------- */

/** The currency the ledger is kept in: the first one seen, else the locale's dollar. */
function currency() {
  const found = ledger.transactions.find((transaction) => transaction.currencyCode);
  return found ? found.currencyCode : DOLLAR_CURRENCY;
}

function formatAmount(cents, currencyCode) {
  const sign = cents < 0 ? '−' : '';
  const absolute = Math.abs(Math.round(cents));
  const whole = String(Math.floor(absolute / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = String(absolute % 100).padStart(2, '0');
  const symbol = SYMBOLS[currencyCode] || `${currencyCode} `;
  return `${sign}${symbol}${whole}.${fraction}`;
}

function signedAmount(cents) {
  if (cents > 0) return `+${formatAmount(cents, currency())}`;
  if (cents < 0) return `−${formatAmount(-cents, currency())}`;
  return formatAmount(0, currency());
}

/** "+80" / "−50" for a calendar cell, where there is no room for cents. */
function compactAmount(cents) {
  const size = Math.max(1, Math.round(Math.abs(cents) / 100));
  return `${cents < 0 ? '−' : '+'}${size}`;
}

function shortDay(key) {
  const date = dateOf(key);
  return date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

/** "Sep 21" — the month and day, for the week's heading. */
function dayMonth(key) {
  return dateOf(key).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function longDay(key) {
  const date = dateOf(key);
  return date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
}

function dateOf(key) {
  const year = Number(key.slice(0, 4));
  const month = Number(key.slice(5, 7));
  const day = Number(key.slice(8, 10));
  return new Date(year, month - 1, day);
}

/** Whole cents from a typed amount: "40", "40.5", "1,234.50". NaN when it is not money. */
function centsFromText(text) {
  const cleaned = String(text || '').trim().replace(/,/g, '');
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return NaN;
  return Math.round(Number(cleaned) * 100);
}

/** "40.50" from cents, for putting back into a field. */
function textFromCents(cents) {
  return (Math.round(cents) / 100).toFixed(2);
}

/** True when `cents` is a part of a charge of `chargedCents`: whole, from zero up to the whole charge. */
function isShare(cents, chargedCents) {
  return Number.isInteger(cents) && cents >= 0 && cents <= chargedCents;
}

function amountFromInput(text) {
  const cleaned = String(text || '').replace(/[^\d.]/g, '');
  const value = Number(cleaned);
  return Number.isFinite(value) ? Math.round(value * 100) : NaN;
}

function messageOf(error) {
  return error && error.message ? error.message : String(error);
}

/** "just now", "12 minutes ago", "2 hours ago", or the day it happened. */
function timeAgo(iso) {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return 'a moment ago';

  const seconds = Math.max(0, Math.round((Date.now() - then.getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  return shortDay(dayKey(then));
}

/* ---------------------------------------------------------------------- *
 * Offline
 * ---------------------------------------------------------------------- */

// The worker is what lets the app open with no signal, on the copy it last saw
// online. A browser without one still runs the page, only not offline.
if ('serviceWorker' in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);

  // A new snapshot means this page is the old build: reload once into the new
  // one, so markup and script never come from two deploys.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) window.location.reload();
  });

  // updateViaCache 'none' asks for the worker script itself fresh, rather than
  // from the browser's own copy of it, so a deploy is noticed on the next launch.
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {});
}

/* ---------------------------------------------------------------------- *
 * Start
 * ---------------------------------------------------------------------- */

renderAll();
renderVault();

if (vault) {
  if (vault.lastSavedAt) setVaultStatus(`Last saved to the vault · ${timeAgo(vault.lastSavedAt)}`, '');
  // Anything changed while offline still gets out; an empty phone says so
  // instead of overwriting the vault.
  scheduleVaultPush();
}

if (!saveLedger(ledger)) {
  els.storageNote.textContent = 'This browser will not keep data for this site, so nothing will be remembered. Try a normal (not private) window.';
}
