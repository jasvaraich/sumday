/**
 * The page: it wires the ledger, the reader and the vault to index.html.
 * The modules it imports hold no DOM code of their own; everything that draws
 * something lives here.
 */

import { parseTransactions, dollarCurrencyForLocale, isChromeLine, normaliseLine, AMOUNT_RE } from './parser.js';
import { dayKey, addDays, weekdayOf, dayKeyOf, daysInMonth, dayTotals, searchTotals, monthTotals, weekTotals, incomeShare, expenseShare, periodDays, shareOf, isLedgerEmpty, recordedMatches, MANUAL_DATE_SOURCE } from './ledger.js';
import { loadLedger, saveLedger, addTransactions, addIncome, updateIncome, removeIncome, addSpread, updateSpread, removeSpread, removeTransaction, setAmounts, addManualTransaction, loadVault, saveVault, loadField, loadAi } from './storage.js';
import { backupToText } from './backup.js';
import { vaultWrite } from './vault.js';
import { aiTidy } from './ai.js';
import { nameFromBook, rememberName, forgetName } from './names.js';

const els = {
  dayLabel: document.getElementById('day-label'),
  dayToday: document.getElementById('day-today'),
  dayNet: document.getElementById('day-net'),
  dayIncome: document.getElementById('day-income'),
  dayExpense: document.getElementById('day-expense'),
  monthLabel: document.getElementById('month-label'),
  calendar: document.getElementById('calendar'),
  dayRows: document.getElementById('day-rows'),
  searchOpen: document.getElementById('search-open'),
  searchSheet: document.getElementById('search-sheet'),
  searchClose: document.getElementById('search-close'),
  searchInput: document.getElementById('search-input'),
  searchLive: document.getElementById('search-live'),
  searchSummary: document.getElementById('search-summary'),
  searchCount: document.getElementById('search-count'),
  searchIn: document.getElementById('search-in'),
  searchOut: document.getElementById('search-out'),
  searchNet: document.getElementById('search-net'),
  searchNote: document.getElementById('search-note'),
  searchResults: document.getElementById('search-results'),
  searchPills: document.getElementById('search-pills'),
  filterOpen: document.getElementById('search-filters'),
  filterCount: document.getElementById('search-filter-count'),
  filterSheet: document.getElementById('filter-sheet'),
  filterClose: document.getElementById('filter-close'),
  filterFrom: document.getElementById('filter-from'),
  filterTo: document.getElementById('filter-to'),
  filterMin: document.getElementById('filter-min'),
  filterMax: document.getElementById('filter-max'),
  filterDirections: [...document.querySelectorAll('[data-direction]')],
  filterPresets: [...document.querySelectorAll('[data-preset]')],
  filterClear: document.getElementById('filter-clear'),
  importSheet: document.getElementById('import-sheet'),
  importClose: document.getElementById('import-close'),
  importRows: document.getElementById('import-rows'),
  importStatus: document.getElementById('import-status'),
  importAdd: document.getElementById('import-add'),
  importTidy: document.getElementById('import-tidy'),
  addOpen: document.getElementById('add-open'),
  incomeOpen: document.getElementById('income-open'),
  addSheet: document.getElementById('add-sheet'),
  addClose: document.getElementById('add-close'),
  addSave: document.getElementById('add-save'),
  addSegments: [...document.querySelectorAll('.segment')],
  addForms: [...document.querySelectorAll('.add-form')],
  weekLabel: document.getElementById('week-label'),
  weekCalendar: document.getElementById('week-calendar'),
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
  spreadStart: document.getElementById('spread-start'),
  spreadDays: document.getElementById('spread-days'),
  spreadToggle: document.getElementById('spread-toggle'),
  expensePlain: document.getElementById('expense-plain'),
  expenseSpread: document.getElementById('expense-spread'),
  addTitle: document.getElementById('add-title'),
  addRemove: document.getElementById('add-remove'),
  addSegmentsRow: document.getElementById('add-segments'),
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
  undo: document.getElementById('undo'),
  undoText: document.getElementById('undo-text'),
  undoButton: document.getElementById('undo-do'),
  undoDismiss: document.getElementById('undo-close'),
  importUndo: document.getElementById('import-undo'),
  importUndoText: document.getElementById('import-undo-text'),
  importUndoButton: document.getElementById('import-undo-do'),
  importUndoDismiss: document.getElementById('import-undo-close'),
};

// "$" means CAD on a Canadian phone, USD elsewhere.
const DOLLAR_CURRENCY = dollarCurrencyForLocale(navigator.language || 'en-US');

// A day the screenshot did not give, picked while reviewing what was read.
const REVIEWED_DATE_SOURCE = 'set at review';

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
let openRow = null; // fingerprint of the transaction whose actions are showing

// Rows read from a screenshot, waiting on the review sheet.
let pendingImport = null;
let openImportRow = -1;
let tidyingImport = false; // one tidy call at a time while the sheet waits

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
}

function renderDay() {
  const totals = dayTotals(selected, ledger);

  els.dayLabel.textContent = shortDay(selected);
  els.dayToday.textContent = selected === todayKey() ? 'Today' : '';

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
  // Picking a day is a tap somewhere else: any row's actions and fields close.
  openRow = null;
  editing = null;
  renderDay();
  renderWeekStrip();
  renderCalendar();
  renderDayRows();
  if (els.monthSheet.open) els.monthSheet.close();
}

/**
 * How many weeks the strip draws, as pages. Odd, so the week around the day on
 * screen is the middle page and there is room to swipe either way.
 */
const WEEK_PAGES = 9;
const WEEK_MIDDLE = (WEEK_PAGES - 1) / 2;

// The Sunday the strip's middle page starts on. The strip is redrawn around the
// day on screen, so this is that day's week, and a swipe is measured from it.
let stripStart = '';

/** The weeks around the day on screen, a page each, Sunday first. */
function renderWeekStrip() {
  const today = todayKey();
  stripStart = addDays(selected, -weekdayOf(selected));

  const pages = document.createDocumentFragment();
  for (let page = 0; page < WEEK_PAGES; page += 1) {
    const week = document.createElement('div');
    week.className = 'week-page';
    for (const day of weekTotals(addDays(stripStart, (page - WEEK_MIDDLE) * 7), ledger)) {
      week.append(calendarCell(day, today));
    }
    pages.append(week);
  }

  els.weekLabel.textContent = `${dayMonth(stripStart)} – ${dayMonth(addDays(stripStart, 6))}`;
  els.weekCalendar.textContent = '';
  els.weekCalendar.append(pages);

  // Redrawn from its first page, the strip is put back with the day on screen in the middle.
  const width = els.weekCalendar.clientWidth;
  if (width) els.weekCalendar.scrollLeft = WEEK_MIDDLE * width;
}

/**
 * A swipe has come to rest: the page left on screen becomes the week the whole
 * screen is about, and the day moves by whole weeks so it keeps its weekday.
 */
function settleWeekScroll() {
  const width = els.weekCalendar.clientWidth;
  if (!width) return;
  const offset = Math.round(els.weekCalendar.scrollLeft / width) - WEEK_MIDDLE;
  if (offset === 0) return;
  selectDay(addDays(stripStart, offset * 7 + weekdayOf(selected)));
}

/**
 * How many months the month sheet draws, as pages. Odd, so the month on screen
 * is the middle page and there is room to scroll either way.
 */
const MONTH_PAGES = 7;
const MONTH_MIDDLE = (MONTH_PAGES - 1) / 2;

// The month the pages were drawn around, which is the middle one. A scroll is
// measured from it, so it is not the same as `view`: that follows the top page.
let monthAnchor = { year: 0, month: 0 };

/** The month `offset` months away from `from`, either being 1-12. */
function monthFrom(from, offset) {
  return {
    year: from.year + Math.floor((from.month - 1 + offset) / 12),
    month: ((from.month - 1 + offset) % 12 + 12) % 12 + 1,
  };
}

/** "December 2026" for a month counted 1-12. */
function monthName(year, month) {
  return new Date(year, month - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

/** The months around the one on screen, a page each, the month on screen in the middle. */
function renderCalendar() {
  // The months live in the sheet and nowhere else, so a redraw with it closed is
  // work nobody sees: seven months of a ledger that can be long.
  if (!els.monthSheet.open) return;

  const today = todayKey();
  monthAnchor = { year: view.year, month: view.month };
  els.monthLabel.textContent = monthName(view.year, view.month);

  const pages = document.createDocumentFragment();
  for (let page = 0; page < MONTH_PAGES; page += 1) {
    const month = monthFrom(monthAnchor, page - MONTH_MIDDLE);

    const grid = document.createElement('div');
    grid.className = 'month-page';
    grid.setAttribute('aria-label', monthName(month.year, month.month));

    const leading = weekdayOf(dayKeyOf(month.year, month.month, 1));
    for (let i = 0; i < leading; i += 1) {
      const blank = document.createElement('span');
      blank.className = 'cal-cell blank';
      grid.append(blank);
    }
    for (const day of monthTotals(month.year, month.month, ledger)) grid.append(calendarCell(day, today));
    pages.append(grid);
  }

  els.calendar.textContent = '';
  els.calendar.append(pages);

  // Redrawn from its first page, the sheet is put back with the month on screen in the middle.
  const middle = els.calendar.children[MONTH_MIDDLE];
  if (middle) els.calendar.scrollTop = middle.offsetTop;
}

/** Which page is at the top of the month sheet, counted from the middle one. */
function monthOffsetOnScreen() {
  let best = 0;
  let nearest = Infinity;
  for (const [index, page] of [...els.calendar.children].entries()) {
    const distance = Math.abs(page.offsetTop - els.calendar.scrollTop);
    if (distance < nearest) { nearest = distance; best = index; }
  }
  return best - MONTH_MIDDLE;
}

/** The day's rows, grouped: money in first, then money out, each with its own subtotal. */
function renderDayRows() {
  const rows = ledger.transactions.filter((transaction) => transaction.date === selected);
  const incomes = ledger.incomes.filter((income) => incomeShare(income, selected) > 0);
  const spreads = ledger.spreads.filter((spread) => expenseShare(spread, selected) > 0);

  // A panel stays open only on the day it was opened for.
  if (editing && !rows.some((row) => row.fingerprint === editing)) editing = null;
  if (openRow && !rows.some((row) => row.fingerprint === openRow)) openRow = null;

  els.dayRows.textContent = '';

  if (rows.length === 0 && incomes.length === 0 && spreads.length === 0) {
    const calm = document.createElement('p');
    calm.className = 'calm';
    calm.textContent = 'Nothing recorded on this day.';
    els.dayRows.append(calm);
    return;
  }

  const totals = dayTotals(selected, ledger);
  const list = document.createDocumentFragment();

  if (incomes.length > 0) {
    list.append(dayGroup('In', totals.incomeCents, incomes.map(incomeElement)));
  }

  if (rows.length > 0 || spreads.length > 0) {
    const out = [];
    for (const row of rows) {
      out.push(transactionElement(row));
      if (editing === row.fingerprint) out.push(amountsEditor(row));
    }
    out.push(...spreads.map(spreadElement));
    list.append(dayGroup('Out', totals.expenseCents, out));
  }

  els.dayRows.append(list);
}

/* ---------------------------------------------------------------------- *
 * Search
 * ---------------------------------------------------------------------- */

// What the filter sheet holds. Text fields keep what was typed so a partial
// amount is not rewritten under the finger; the sheet reads them as cents.
const searchFilters = { direction: 'all', from: '', to: '', min: '', max: '' };

const SEARCH_MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
  apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
  aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10,
  nov: 11, november: 11, dec: 12, december: 12,
};

/** The name a result is shown by, in the ledger's own words. */
function searchNameOf(match) {
  const entry = match.entry || {};
  if (match.kind === 'income') return entry.label || 'Income';
  if (match.kind === 'spread') return entry.label || 'Spread expense';
  return entry.merchant || 'No merchant read';
}

/** The words searched, without the fallback a result is shown with. */
function searchTextOf(match) {
  const entry = match.entry || {};
  return match.kind === 'transaction'
    ? (entry.merchant || '')
    : (entry.label || '');
}

/** The key the day rows and a result share, for finding the row again. */
function entryDomKey(kind, entry) {
  if (kind === 'transaction') return `transaction:${entry.fingerprint || ''}`;
  const id = entry.id || `${entry.startsOn}|${entry.amountCents}|${entry.label || ''}`;
  return `${kind}:${id}`;
}

/** Lower-case, without accents, so spelling does not have to be exact. */
function searchable(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
}

/** The last day an entry belongs to: its one day, or the end of its spread. */
function searchLastDay(match) {
  if (typeof match.lastDay === 'string') return match.lastDay;
  const entry = match.entry || {};
  if (match.kind === 'transaction') return String(entry.date || '');
  const start = String(entry.startsOn || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return start;
  const days = Math.max(1, Math.round(Number(entry.coversDays) || 1));
  return addDays(start, days - 1);
}

/** The day an entry starts on. */
function searchFirstDay(match) {
  if (typeof match.firstDay === 'string') return match.firstDay;
  const entry = match.entry || {};
  return match.kind === 'transaction' ? String(entry.date || '') : String(entry.startsOn || '');
}

/** "Dec 18, 2026" for a result, with the year since search looks at all time. */
function searchDayLabel(key) {
  const text = String(key || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return 'No day';
  return dateOf(text).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** The entry's date, or the span it covers, for the result's second line. */
function searchWhen(match) {
  const first = searchFirstDay(match);
  const last = searchLastDay(match);
  return first === last ? searchDayLabel(first) : `${searchDayLabel(first)} – ${searchDayLabel(last)}`;
}

/** What the ledger counts for this entry: your part, or the whole amount. */
function searchAmountOf(match) {
  if (Number.isInteger(match.countedCents)) return match.countedCents;
  const entry = match.entry || {};
  if (match.kind === 'transaction') return shareOf(entry);
  const amount = Math.round(entry.amountCents);
  return Number.isFinite(amount) ? amount : 0;
}

function searchCurrencyOf(match) {
  return match.kind === 'transaction' && match.entry && match.entry.currencyCode
    ? match.entry.currencyCode
    : currency();
}

/** Cents from a filter amount field, or null when it is empty or not money. */
function filterCents(text) {
  const cleaned = String(text || '').replace(/[^\d.]/g, '');
  if (!cleaned) return null;
  const cents = centsFromText(cleaned);
  return Number.isInteger(cents) ? cents : null;
}

/** The filters the sheet currently stands for, with amounts already in cents. */
function currentSearchFilters() {
  return {
    direction: searchFilters.direction,
    from: searchFilters.from,
    to: searchFilters.to,
    minCents: filterCents(searchFilters.min),
    maxCents: filterCents(searchFilters.max),
  };
}

function hasSearchFilters(filters = currentSearchFilters()) {
  return filters.direction !== 'all'
    || Boolean(filters.from)
    || Boolean(filters.to)
    || filters.minCents !== null
    || filters.maxCents !== null;
}

/** True when an entry's own date, or a covered range, overlaps the bound. */
function entryMatchesFilters(match, filters) {
  if (filters.direction === 'in' && match.kind !== 'income') return false;
  if (filters.direction === 'out' && match.kind === 'income') return false;

  // A range is compared as two plain dates: no day inside it is ever walked.
  const first = searchFirstDay(match);
  const last = searchLastDay(match);
  if (filters.from && last < filters.from) return false;
  if (filters.to && first > filters.to) return false;

  const amount = searchAmountOf(match);
  if (filters.minCents !== null && amount < filters.minCents) return false;
  if (filters.maxCents !== null && amount > filters.maxCents) return false;
  return true;
}

/** "Dec 18, 2026 – Dec 31, 2026", or the one end that is set. */
function filterDateLabel(from, to) {
  const start = from ? searchDayLabel(from) : '';
  const end = to ? searchDayLabel(to) : '';
  if (start && end) return start === end ? start : `${start} – ${end}`;
  if (start) return `From ${start}`;
  return `Until ${end}`;
}

/** "$20.00 – $80.00", or the one end that is set. */
function filterAmountLabel(minCents, maxCents) {
  if (minCents !== null && maxCents !== null) {
    return `${formatAmount(minCents, currency())} – ${formatAmount(maxCents, currency())}`;
  }
  if (minCents !== null) return `At least ${formatAmount(minCents, currency())}`;
  return `Up to ${formatAmount(maxCents, currency())}`;
}

/** The filters that are set, each with the way to clear only it. */
function activeFilterPills() {
  const filters = currentSearchFilters();
  const pills = [];

  if (filters.direction !== 'all') {
    pills.push({
      label: filters.direction === 'out' ? 'Out only' : 'In only',
      remove: () => { searchFilters.direction = 'all'; },
    });
  }
  if (filters.from || filters.to) {
    pills.push({
      label: filterDateLabel(filters.from, filters.to),
      remove: () => { searchFilters.from = ''; searchFilters.to = ''; },
    });
  }
  if (filters.minCents !== null || filters.maxCents !== null) {
    pills.push({
      label: filterAmountLabel(filters.minCents, filters.maxCents),
      remove: () => { searchFilters.min = ''; searchFilters.max = ''; },
    });
  }
  return pills;
}

/** The filter button's badge, the direction buttons, and the removable pills. */
function renderFilterChrome() {
  for (const button of els.filterDirections) {
    const active = button.dataset.direction === searchFilters.direction;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  }

  const pills = activeFilterPills();
  els.searchPills.textContent = '';
  els.searchPills.hidden = pills.length === 0;
  if (pills.length > 0) {
    const list = document.createDocumentFragment();
    for (const pill of pills) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'filter-pill';
      button.setAttribute('aria-label', `Remove filter: ${pill.label}`);

      const label = document.createElement('span');
      label.textContent = pill.label;
      const close = document.createElement('span');
      close.className = 'filter-pill-x';
      close.textContent = '×';
      close.setAttribute('aria-hidden', 'true');

      button.append(label, close);
      button.addEventListener('click', () => {
        pill.remove();
        renderFilterState();
        renderSearch();
      });
      list.append(button);
    }
    els.searchPills.append(list);
  }

  els.filterCount.hidden = pills.length === 0;
  els.filterCount.textContent = pills.length > 0 ? String(pills.length) : '';
  els.filterOpen.setAttribute('aria-label', pills.length > 0
    ? `Filters, ${pills.length} active`
    : 'Filters');
}

/** Put the sheet's own fields back on the state, after a preset, clear or pill. */
function renderFilterState() {
  els.filterFrom.value = searchFilters.from;
  els.filterTo.value = searchFilters.to;
  els.filterMin.value = searchFilters.min;
  els.filterMax.value = searchFilters.max;
  renderFilterChrome();
}

/** A date preset fills both bounds and applies at once, without closing. */
function applyDatePreset(preset) {
  const today = todayKey();
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));

  if (preset === 'month') {
    searchFilters.from = dayKeyOf(year, month, 1);
    searchFilters.to = dayKeyOf(year, month, daysInMonth(year, month));
  } else if (preset === 'recent') {
    searchFilters.from = addDays(today, -29);
    searchFilters.to = today;
  } else if (preset === 'year') {
    searchFilters.from = dayKeyOf(year, 1, 1);
    searchFilters.to = dayKeyOf(year, 12, 31);
  } else {
    return;
  }

  renderFilterState();
  renderSearch();
}

function clearSearchFilters() {
  searchFilters.direction = 'all';
  searchFilters.from = '';
  searchFilters.to = '';
  searchFilters.min = '';
  searchFilters.max = '';
  renderFilterState();
  renderSearch();
}

/** Cents from a typed amount, or null when the word is not money. */
function searchAmountFromToken(token) {
  const cleaned = token.replace(/^(?:hk|s|nt)?[$€£¥]/i, '');
  if (!/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/.test(cleaned)
    && !/^\.\d{1,2}$/.test(cleaned)) return null;
  const value = Number(cleaned.replace(/,/g, ''));
  return Number.isFinite(value) ? Math.round(value * 100) : null;
}

/** The words of a search, trimmed of surrounding punctuation. */
function searchTokens(query) {
  return searchable(query)
    .split(/\s+/)
    .map((token) => token.replace(/^[,;:!?()[\]{}"“”]+|[,.;:!?()[\]{}"“”]+$/g, ''))
    .filter((token) => token.length > 0);
}

/**
 * What the person typed, as terms: a date, an amount, or a word to find.
 * A month and the day beside it are one date term, with an optional year.
 */
function parseSearchQuery(query) {
  const tokens = searchTokens(query);
  const terms = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];

    const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(token);
    if (iso) {
      terms.push({ type: 'date', year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) });
      continue;
    }

    const month = SEARCH_MONTHS[token];
    const nextDay = tokens[i + 1] && /^\d{1,2}$/.test(tokens[i + 1]) ? Number(tokens[i + 1]) : 0;
    if (month && nextDay >= 1 && nextDay <= 31) {
      let year = null;
      if (tokens[i + 2] && /^\d{4}$/.test(tokens[i + 2])) {
        year = Number(tokens[i + 2]);
        i += 2;
      } else {
        i += 1;
      }
      terms.push({ type: 'date', year, month, day: nextDay });
      continue;
    }

    const nextMonth = SEARCH_MONTHS[tokens[i + 1]];
    if (/^\d{1,2}$/.test(token)) {
      const day = Number(token);
      if (nextMonth && day >= 1 && day <= 31) {
        let year = null;
        if (tokens[i + 2] && /^\d{4}$/.test(tokens[i + 2])) {
          year = Number(tokens[i + 2]);
          i += 2;
        } else {
          i += 1;
        }
        terms.push({ type: 'date', year, month: nextMonth, day });
        continue;
      }
    }

    const cents = searchAmountFromToken(token);
    if (cents !== null) {
      terms.push({ type: 'amount', cents });
      continue;
    }

    terms.push({ type: 'text', text: token });
  }

  return terms;
}

/** The day inside an entry's date or covered range, or '' when it misses. */
function dateKeyInRange(term, startKey, endKey) {
  if (term.month < 1 || term.month > 12 || term.day < 1) return '';

  const years = [];
  if (term.year) {
    years.push(term.year);
  } else {
    const first = Number(startKey.slice(0, 4));
    const last = Number(endKey.slice(0, 4));
    for (let year = first; year <= last; year += 1) years.push(year);
  }

  for (const year of years) {
    if (term.day > daysInMonth(year, term.month)) continue;
    const key = dayKeyOf(year, term.month, term.day);
    if (key >= startKey && key <= endKey) return key;
  }
  return '';
}

/** True when an entry's amount, or a shared charge's whole amount, is this. */
function searchAmountMatches(match, cents) {
  if (searchAmountOf(match) === cents) return true;
  if (match.kind !== 'transaction') return false;
  const charged = Number.isInteger(match.chargedCents)
    ? match.chargedCents
    : Math.round(match.entry.amountCents);
  return charged === cents;
}

/** Every term must find a home in the entry. */
function entryMatchesTerms(match, terms) {
  return terms.every((term) => {
    if (term.type === 'text') {
      const text = typeof match.text === 'string' ? match.text : searchable(searchTextOf(match));
      return text.includes(term.text);
    }
    if (term.type === 'amount') return searchAmountMatches(match, term.cents);
    if (term.type === 'date') {
      return dateKeyInRange(term, searchFirstDay(match), searchLastDay(match)) !== '';
    }
    return false;
  });
}

function allSearchEntries() {
  const matches = [];
  for (const row of ledger.transactions || []) {
    if (row && typeof row === 'object') matches.push({ kind: 'transaction', entry: row });
  }
  for (const spread of ledger.spreads || []) {
    if (spread && typeof spread === 'object') matches.push({ kind: 'spread', entry: spread });
  }
  for (const income of ledger.incomes || []) {
    if (income && typeof income === 'object') matches.push({ kind: 'income', entry: income });
  }
  return matches;
}

/** The newest first, by the day an entry starts, then by the day it ends. */
function searchNewestFirst(a, b) {
  const starts = searchFirstDay(b).localeCompare(searchFirstDay(a));
  if (starts !== 0) return starts;
  return searchLastDay(b).localeCompare(searchLastDay(a));
}

/** Every entry matching all the terms and filters; with neither, the 50 newest. */
function searchMatchesFor(terms, filters) {
  const matches = allSearchEntries()
    .filter((match) => entryMatchesTerms(match, terms) && entryMatchesFilters(match, filters))
    .sort(searchNewestFirst);

  if (terms.length === 0 && !hasSearchFilters(filters)) return matches.slice(0, 50);
  return matches;
}

/** The day a result opens on: its own, or the matched day inside its range. */
function searchMatchedDay(match, terms) {
  if (match.kind === 'transaction') return match.entry.date;
  for (const term of terms) {
    if (term.type !== 'date') continue;
    const day = dateKeyInRange(term, searchFirstDay(match), searchLastDay(match));
    if (day) return day;
  }
  return match.entry.startsOn;
}

/** Close search, open that day, and put the matching row in the middle of the view. */
function revealSearchResult(match, terms) {
  els.searchSheet.close();
  selectDay(searchMatchedDay(match, terms));
  const key = entryDomKey(match.kind, match.entry);
  const row = [...els.dayRows.querySelectorAll('.txn')]
    .find((element) => element.dataset.entryKey === key);
  if (row) row.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

/** One matching entry, as a quiet row that opens its day. */
function searchResultElement(match, terms) {
  const name = searchNameOf(match);
  const amount = searchAmountOf(match);
  const currencyCode = searchCurrencyOf(match);
  const isIncome = match.kind === 'income';

  const row = document.createElement('button');
  row.type = 'button';
  row.className = isIncome ? 'search-result in' : 'search-result';
  row.setAttribute('aria-label', `${name}, ${formatAmount(amount, currencyCode)}, ${searchWhen(match)}`);

  const main = document.createElement('div');
  main.className = 'txn-main';

  const title = document.createElement('div');
  title.className = 'txn-name';
  title.textContent = name;

  const meta = document.createElement('div');
  meta.className = 'txn-meta';
  let metaText = `${searchWhen(match)} · ${isIncome ? 'In' : 'Out'}`;
  if (match.kind === 'transaction') {
    const charged = Math.round(match.entry.amountCents);
    if (amount !== charged) metaText += ` · of ${formatAmount(charged, currencyCode)} charged`;
  }
  meta.textContent = metaText;

  main.append(title, meta);

  const sum = document.createElement('div');
  sum.className = 'txn-amount';
  sum.textContent = formatAmount(amount, currencyCode);

  row.append(main, sum);
  row.addEventListener('click', () => { revealSearchResult(match, terms); });
  return row;
}

function renderSearchResults(matches, query, hasQuery, terms, filtersActive) {
  els.searchResults.textContent = '';

  if (matches.length === 0) {
    const calm = document.createElement('p');
    calm.className = 'calm';
    if (filtersActive && hasQuery) {
      calm.textContent = `No entries match “${String(query || '').trim()}” with these filters. Try another search or remove a filter.`;
    } else if (filtersActive) {
      calm.textContent = 'No entries match these filters. Remove one or clear all.';
    } else if (hasQuery) {
      calm.textContent = `No entries match “${String(query || '').trim()}”. Try a name, a date like Dec 18, or an amount.`;
    } else {
      calm.textContent = 'Nothing recorded yet. Add an expense or income to search it.';
    }
    els.searchResults.append(calm);
    return;
  }

  const list = document.createDocumentFragment();
  for (const match of matches) list.append(searchResultElement(match, terms));
  els.searchResults.append(list);
}

/** The totals above the results, and the results themselves, after every key. */
function renderSearch() {
  const query = els.searchInput.value;
  const terms = parseSearchQuery(query);
  const filters = currentSearchFilters();
  const filtersActive = hasSearchFilters(filters);
  const matches = searchMatchesFor(terms, filters);
  const totals = searchTotals(matches);

  els.searchLive.textContent = matches.length === 0
    ? (terms.length === 0 && !filtersActive ? 'No entries recorded.' : 'No entries match.')
    : terms.length === 0 && !filtersActive
      ? `${matches.length} newest ${matches.length === 1 ? 'entry' : 'entries'}.`
      : `${matches.length} ${matches.length === 1 ? 'entry' : 'entries'} found.`;

  els.searchSummary.hidden = totals.count === 0;
  if (totals.count > 0) {
    els.searchCount.textContent = `${totals.count} ${totals.count === 1 ? 'entry' : 'entries'}`;
    els.searchIn.textContent = formatAmount(totals.incomeCents, currency());
    els.searchOut.textContent = formatAmount(totals.expenseCents, currency());
    els.searchNet.textContent = signedAmount(totals.netCents);
    els.searchNet.className = totals.netCents > 0 ? 'up'
      : totals.netCents < 0 ? 'down'
      : '';
    els.searchNote.hidden = !totals.shared;
    els.searchNote.textContent = totals.shared ? 'Shared charges count your part.' : '';
  } else {
    els.searchNote.hidden = true;
    els.searchNote.textContent = '';
  }

  renderSearchResults(matches, query, terms.length > 0, terms, filtersActive);
}

/** A heading carrying the group's subtotal, over the rows it counts. */
function dayGroup(label, subtotalCents, children) {
  const group = document.createElement('div');
  group.className = 'day-group';

  const heading = document.createElement('h3');
  heading.className = label === 'In' ? 'day-heading in' : 'day-heading';

  const name = document.createElement('span');
  name.textContent = label;

  const sum = document.createElement('span');
  sum.className = 'sum';
  sum.textContent = formatAmount(subtotalCents, currency());

  heading.append(name, sum);

  const items = document.createElement('div');
  items.className = 'day-items';
  items.append(...children);

  group.append(heading, items);
  return group;
}

// A tap anywhere else puts the row back: the actions and their fields belong to
// that one row, and leaving either showing made the day look as if it were still
// being changed. Tapping the row itself is its own toggle.
document.addEventListener('click', (event) => {
  if (!openRow && !editing) return;
  if (typeof event.target.closest !== 'function') return;
  if (event.target.closest('.share-editor')) return;

  const row = event.target.closest('.txn');
  if (row && row.dataset.fingerprint === openRow) return;

  openRow = null;
  editing = null;
  renderDayRows();
});

/** An income on this day: its slice, and the way in to change what it covers. */
function incomeElement(income) {
  const last = addDays(income.startsOn, income.coversDays - 1);

  return entryElement({
    className: 'txn row in',
    label: income.label || 'Income',
    meta: `${formatAmount(income.amountCents, currency())} from ${shortDay(income.startsOn)} to ${shortDay(last)}`,
    mine: incomeShare(income, selected),
    entry: income,
    kind: 'income',
  });
}

/** A spread expense on this day: its slice, and the way in to change what it covers. */
function spreadElement(spread) {
  const last = addDays(spread.startsOn, spread.coversDays - 1);

  return entryElement({
    className: 'txn row spread',
    label: spread.label || 'Spread expense',
    meta: `${formatAmount(spread.amountCents, currency())} from ${shortDay(spread.startsOn)} to ${shortDay(last)}`,
    mine: expenseShare(spread, selected),
    entry: spread,
    kind: 'spread',
  });
}

/** One income or spread expense, as the row that opens its own fields. */
function entryElement({ className, label, meta: metaText, mine, entry, kind }) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = className;
  row.dataset.entryKey = entryDomKey(kind, entry);
  row.setAttribute('aria-label', `Edit ${label}, ${formatAmount(mine, currency())} on this day`);

  const main = document.createElement('div');
  main.className = 'txn-main';

  const name = document.createElement('div');
  name.className = 'txn-name';
  name.textContent = label;

  const meta = document.createElement('div');
  meta.className = 'txn-meta';
  meta.textContent = metaText;

  main.append(name, meta);

  const amount = document.createElement('div');
  amount.className = 'txn-amount';
  amount.textContent = formatAmount(mine, currency());

  row.append(main, amount);
  row.addEventListener('click', () => { openEntry(entry, kind); });
  return row;
}

/** One transaction: your part, the full charge when it was shared, and its actions. */
function transactionElement(row) {
  const charged = Math.round(row.amountCents);
  const mine = shareOf(row);
  // The actions stay with the amounts panel: hiding them while it is open left
  // the row looking plain with its Charged/Your part inputs still on screen.
  const open = openRow === row.fingerprint || editing === row.fingerprint;
  const read = row.dateSource === MANUAL_DATE_SOURCE ? 'added by hand'
    : row.dateSource ? `read “${row.dateSource}”` : 'no date read';

  const el = document.createElement('div');
  el.className = 'txn';
  el.dataset.fingerprint = row.fingerprint;
  el.dataset.entryKey = entryDomKey('transaction', row);
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.setAttribute('aria-expanded', String(open));
  el.setAttribute(
    'aria-label',
    `${row.merchant || 'No merchant read'}, ${formatAmount(mine, row.currencyCode)}. `
      + `${open ? 'Hide' : 'Show'} its actions`,
  );

  // The row itself is the way to Edit and Remove: on every row, all the time,
  // they stood between the day and what it came to.
  const reveal = () => {
    openRow = open ? null : row.fingerprint;
    renderDayRows();
  };
  el.addEventListener('click', (event) => {
    if (event.target.closest('button')) return;
    reveal();
  });
  el.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (event.target.closest('button')) return;
    event.preventDefault();
    reveal();
  });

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
  part.hidden = !open;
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
  remove.hidden = !open;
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

    // Saving what was already there is not a change, and offering to undo it
    // would be offering to undo nothing.
    const changed = total !== Math.round(row.amountCents) || mine !== shareOf(row);

    const before = snapshot(ledger);
    ledger = setAmounts(ledger, row.fingerprint, total, mine);
    if (!commit()) {
      note.textContent = 'This browser would not save the amounts. Nothing is being kept on this device.';
      return;
    }
    editing = null;
    openRow = null;
    if (changed) offerUndo(before, 'Amounts changed');
    // Everything, not just the rows: the day's number and the week change too.
    renderAll();
  });

  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'link-button';
  cancel.textContent = 'Cancel';
  cancel.addEventListener('click', () => {
    editing = null;
    openRow = null;
    renderDayRows();
  });

  const actions = document.createElement('div');
  actions.className = 'share-row';
  actions.append(save, cancel);

  panel.append(summary, chargeRow, partRow, others, actions, note);
  update();
  return panel;
}

// A swipe of the week: the label follows the pages as they pass, and the day
// moves once the strip comes to rest.
let weekScrollTimer = 0;

els.weekCalendar.addEventListener('scroll', () => {
  const width = els.weekCalendar.clientWidth;
  if (width) {
    const page = Math.round(els.weekCalendar.scrollLeft / width);
    const sunday = addDays(stripStart, (page - WEEK_MIDDLE) * 7);
    els.weekLabel.textContent = `${dayMonth(sunday)} – ${dayMonth(addDays(sunday, 6))}`;
  }

  clearTimeout(weekScrollTimer);
  weekScrollTimer = setTimeout(settleWeekScroll, 160);
}, { passive: true });

els.monthOpen.addEventListener('click', () => {
  // Open first: the months are centred on the one on screen, and that needs a sheet with a height.
  els.monthSheet.showModal();
  renderCalendar();
});

els.monthClose.addEventListener('click', () => { els.monthSheet.close(); });

els.searchOpen.addEventListener('click', () => {
  els.searchInput.value = '';
  els.searchSheet.showModal();
  renderFilterChrome();
  renderSearch();
  els.searchInput.focus();
});
els.searchClose.addEventListener('click', () => { els.searchSheet.close(); });
els.searchSheet.addEventListener('close', () => {
  els.filterOpen.setAttribute('aria-expanded', 'false');
  if (els.filterSheet.open) els.filterSheet.close();
});
// iOS can replace search text through autocorrect or the keyboard's own search
// action without the same input event; every route redraws the same results.
for (const eventName of ['input', 'change', 'search', 'keyup', 'compositionend']) {
  els.searchInput.addEventListener(eventName, renderSearch);
}

els.filterOpen.addEventListener('click', () => {
  renderFilterState();
  if (!els.filterSheet.open) els.filterSheet.showModal();
  els.filterOpen.setAttribute('aria-expanded', 'true');
});
els.filterClose.addEventListener('click', () => { els.filterSheet.close(); });
els.filterSheet.addEventListener('close', () => {
  els.filterOpen.setAttribute('aria-expanded', 'false');
});

for (const button of els.filterDirections) {
  button.addEventListener('click', () => {
    searchFilters.direction = button.dataset.direction;
    renderFilterChrome();
    renderSearch();
  });
}

els.filterFrom.addEventListener('input', () => {
  searchFilters.from = els.filterFrom.value;
  renderFilterChrome();
  renderSearch();
});
els.filterTo.addEventListener('input', () => {
  searchFilters.to = els.filterTo.value;
  renderFilterChrome();
  renderSearch();
});
els.filterMin.addEventListener('input', () => {
  searchFilters.min = els.filterMin.value;
  renderFilterChrome();
  renderSearch();
});
els.filterMax.addEventListener('input', () => {
  searchFilters.max = els.filterMax.value;
  renderFilterChrome();
  renderSearch();
});

for (const button of els.filterPresets) {
  button.addEventListener('click', () => { applyDatePreset(button.dataset.preset); });
}

els.filterClear.addEventListener('click', () => { clearSearchFilters(); });

/* ---------------------------------------------------------------------- *
 * The Add sheet
 * ---------------------------------------------------------------------- */

const ADD_LABELS = { expense: 'Add expense', income: 'Add income', spread: 'Spread it' };
const EDIT_LABELS = { income: 'Save income', spread: 'Save spread expense' };

// The income or spread expense the sheet was opened on, when it is an edit.
let editingEntry = null;

function renderAdd() {
  els.addTitle.textContent = editingEntry
    ? (editingEntry.kind === 'income' ? 'Edit income' : 'Edit spread expense')
    : 'Add';
  els.addSegmentsRow.hidden = Boolean(editingEntry);
  els.addRemove.hidden = !editingEntry;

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
  // A screenshot is a list of card purchases; it has nothing to say to a spread.
  els.pick.hidden = spreading;

  if (editingEntry) {
    els.addSave.textContent = EDIT_LABELS[editingEntry.kind];
    return;
  }
  els.addSave.textContent = addSegment === 'expense'
    ? (spreading ? ADD_LABELS.spread : ADD_LABELS.expense)
    : ADD_LABELS[addSegment];
}

function openAdd(segment) {
  editingEntry = null;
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

/** The sheet on an income or a spread expense, its own fields filled in. */
function openEntry(entry, kind) {
  editingEntry = { kind, id: entry.id };
  addSegment = kind === 'income' ? 'income' : 'expense';

  if (kind === 'income') {
    els.incomeAmount.value = textFromCents(entry.amountCents);
    els.incomeDays.value = String(entry.coversDays);
    els.incomeStart.value = entry.startsOn;
    els.incomeName.value = entry.label;
  } else {
    // A spread is entered in the expense fields, with its switch on.
    els.spreadToggle.checked = true;
    els.expenseAmount.value = textFromCents(entry.amountCents);
    els.spreadDays.value = String(entry.coversDays);
    els.spreadStart.value = entry.startsOn;
    els.expenseName.value = entry.label;
    // The days are the entry's own, not a fresh period.
    spreadPeriod = '';
    renderPuck();
  }

  renderAdd();
  setExpenseStatus('', '');
  setIncomeStatus('');
  if (!els.addSheet.open) els.addSheet.showModal();
  focusSegment();
}

function closeAdd() {
  editingEntry = null;
  if (els.addSheet.open) els.addSheet.close();
}

/** The amount field of the open segment, so the keypad comes up at once. */
function focusSegment() {
  const field = addSegment === 'income' ? els.incomeAmount : els.expenseAmount;
  field.focus();
}

els.addRemove.addEventListener('click', () => {
  if (!editingEntry) return;

  const { kind, id } = editingEntry;
  const found = kind === 'income'
    ? ledger.incomes.find((income) => income.id === id)
    : ledger.spreads.find((spread) => spread.id === id);
  if (!found) return;

  const before = snapshot(ledger);
  ledger = kind === 'income' ? removeIncome(ledger, id) : removeSpread(ledger, id);
  if (!commit()) {
    // Keep it on screen, and say why it is still there.
    ledger = before;
    if (kind === 'income') {
      setIncomeStatus('This browser would not save. Nothing is being kept on this device.', 'error');
    } else {
      setExpenseStatus('This browser would not save. Nothing is being kept on this device.', 'error');
    }
    return;
  }

  closeAdd();
  renderAll();
  offerUndo(
    before,
    `Removed ${found.label || (kind === 'income' ? 'income' : 'a spread expense')}`
      + ` · ${formatAmount(found.amountCents, currency())}`,
  );
});

for (const button of els.addSegments) {
  button.addEventListener('click', () => { openAdd(button.dataset.add); });
}

els.addOpen.addEventListener('click', () => { openAdd('expense'); });
els.incomeOpen.addEventListener('click', () => { openAdd('income'); });
els.addClose.addEventListener('click', () => { closeAdd(); });

// The months are scrolled through rather than stepped between: the heading
// follows the month at the top as they pass, and that month becomes the one the
// sheet is about, so it opens there next time. The pages are drawn around the
// month it opened on and are not redrawn on the way, so nothing shifts under
// the finger.
els.calendar.addEventListener('scroll', () => {
  view = monthFrom(monthAnchor, monthOffsetOnScreen());
  els.monthLabel.textContent = monthName(view.year, view.month);
}, { passive: true });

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
  if (!Number.isFinite(coversDays) || coversDays < 1) {
    setIncomeStatus('Enter the days it covers, at least 1.', 'error');
    return;
  }

  const before = snapshot(ledger);
  const wasEditing = Boolean(editingEntry);
  const input = { amountCents, startsOn, coversDays, label: els.incomeName.value };

  ledger = wasEditing
    ? updateIncome(ledger, editingEntry.id, input)
    : addIncome(ledger, input).ledger;

  if (!commit()) {
    ledger = before;
    setIncomeStatus('This browser would not save the income. Nothing is being kept on this device.', 'error');
    return;
  }

  // An edit leaves the day where it is; a new cheque moves to the day it starts.
  if (!wasEditing) {
    selected = startsOn;
    view = { year: Number(startsOn.slice(0, 4)), month: Number(startsOn.slice(5, 7)) };
  }
  els.incomeForm.reset();
  els.incomeStart.value = todayKey();
  els.incomeDays.value = '14';
  closeAdd();
  renderAll();

  if (wasEditing) offerUndo(before, 'Income changed');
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

  const before = snapshot(ledger);
  const result = addManualTransaction(ledger, {
    amountCents,
    date,
    merchant: els.expenseName.value,
    currencyCode: 'CAD',
  });
  ledger = result.ledger;

  if (!commit()) {
    ledger = before;
    setExpenseStatus('This browser would not save the expense. Nothing is being kept on this device.', 'error');
    return;
  }

  selected = date;
  view = { year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) };
  resetExpenseForm(date);
  closeAdd();
  renderAll();
});

/** The same panel, saved as an expense that covers a span of days. */
function saveSpreadExpense(amountCents) {
  const startsOn = els.spreadStart.value;
  const coversDays = Number(els.spreadDays.value);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn)) {
    setExpenseStatus('Pick the first day it covers.', 'error');
    return;
  }
  if (!Number.isFinite(coversDays) || coversDays < 1) {
    setExpenseStatus('Enter the days it covers, at least 1.', 'error');
    return;
  }

  const before = snapshot(ledger);
  const wasEditing = Boolean(editingEntry);
  const input = { amountCents, startsOn, coversDays, label: els.expenseName.value };

  ledger = wasEditing
    ? updateSpread(ledger, editingEntry.id, input)
    : addSpread(ledger, input).ledger;

  if (!commit()) {
    ledger = before;
    setExpenseStatus('This browser would not save the expense. Nothing is being kept on this device.', 'error');
    return;
  }

  // An edit leaves the day where it is; a new expense moves to the day it starts.
  if (!wasEditing) {
    selected = startsOn;
    view = { year: Number(startsOn.slice(0, 4)), month: Number(startsOn.slice(5, 7)) };
  }
  resetExpenseForm(startsOn);
  closeAdd();
  renderAll();

  if (wasEditing) offerUndo(before, 'Spread expense changed');
}

/* ---------------------------------------------------------------------- *
 * Import
 * ---------------------------------------------------------------------- */

/* ---- Review the read ---- */

function setImportStatus(text, tone) {
  els.importStatus.textContent = text;
  if (tone) els.importStatus.dataset.tone = tone;
  else delete els.importStatus.dataset.tone;
}

/** The day a reviewed row takes: the reader's words, or the day picked by hand. */
function importDateSource(row) {
  if (row.date === row.originalDate && row.originalDateSource) return row.originalDateSource;
  return REVIEWED_DATE_SOURCE;
}

function importDateMeta(row) {
  const read = row.originalDateSource
    ? `read “${row.originalDateSource}”`
    : 'no day read';
  return `${row.currencyCode || currency()} · ${read}`;
}

/** A review row as the matcher sees it, with the amount as typed. */
function importCandidate(row) {
  const amountCents = centsFromText(row.amountText);
  return {
    merchant: row.name,
    amountCents: Number.isInteger(amountCents) ? amountCents : 0,
    currencyCode: row.currencyCode,
    date: row.date,
    dateSource: importDateSource(row),
  };
}

/** "Looks like Coffee, $4.50 on Sep 24, 2026 — already recorded". */
function importMatchText(row, match) {
  const name = String(match.merchant || '').trim() || 'No merchant read';
  const amount = formatAmount(match.amountCents, match.currencyCode || row.currencyCode || currency());
  const when = /^\d{4}-\d{2}-\d{2}$/.test(match.date) ? ` on ${searchDayLabel(match.date)}` : '';
  return `Looks like ${name}, ${amount}${when} — already recorded`;
}

/**
 * Mark the rows that look like something already in the ledger. On the first
 * pass a row that looks recorded is left out — the ledger would skip it after
 * Add anyway — so the count on the button is what will really be added. A
 * row that stops looking recorded comes back; a row added back, or left out
 * by hand, keeps the choice the person made.
 */
function flagImportMatches(first = false) {
  if (!pendingImport) return;

  const matches = recordedMatches(
    pendingImport.rows.map(importCandidate),
    ledger.transactions,
  );

  pendingImport.rows.forEach((row, index) => {
    const found = matches[index];
    row.match = found
      ? {
          merchant: found.merchant || '',
          amountCents: Math.round(found.amountCents),
          currencyCode: found.currencyCode || '',
          date: found.date || '',
        }
      : null;

    if (first && row.match) row.autoSkipped = true;
    if (row.autoSkipped) row.included = !row.match;
  });
}

function updateImportAddButton() {
  const count = pendingImport
    ? pendingImport.rows.filter((row) => row.included).length
    : 0;
  els.importAdd.disabled = count === 0;
  els.importAdd.textContent = count === 1 ? 'Add 1 expense' : `Add ${count} expenses`;
}

/** Show the Tidy names link only when a free key is saved and rows are waiting. */
function updateImportTidyButton() {
  const settings = loadAi();
  const ready = Boolean(settings && (settings.key || settings.geminiKey)
    && pendingImport && pendingImport.rows.length > 0);
  els.importTidy.hidden = !ready;
  els.importTidy.disabled = !ready;
  els.importTidy.textContent = tidyingImport ? 'Tidying…' : 'Tidy names';
}

/**
 * Rename each row this phone already has a name for. Returns the indices it
 * renamed and the ones it already knows, and leaves a row the person typed
 * alone.
 */
function applyYourNames(rows) {
  const book = ledger.names || [];
  const named = [];
  const known = [];
  rows.forEach((row, index) => {
    if (row.userEdited) return;
    const preferred = nameFromBook(book, row.readName || row.name);
    if (!preferred) return;
    known.push(index);
    if (preferred === row.name.trim()) return;
    row.tidiedFrom = row.name;
    row.fromBook = true;
    row.name = preferred;
    named.push(index);
  });
  return { named, known };
}

/**
 * Tidy the pending rows' shop names. Your own names, kept on the phone, are
 * used first; only the rows they do not know go to the AI in one batched
 * request, and only their names, amounts and currencies go. A name you typed
 * yourself is left as it is. A row whose name changes shows what it was; a row
 * that stops looking clean is left as read, with one plain line saying why if
 * the answer cannot be used.
 */
async function tidyImportNames() {
  if (!pendingImport || tidyingImport) return;
  const settings = loadAi();
  if (!settings || (!settings.key && !settings.geminiKey)) {
    updateImportTidyButton();
    setImportStatus('Paste a free AI key in Data first.', 'error');
    return;
  }

  const current = pendingImport;
  const { named, known } = applyYourNames(current.rows);
  const settled = new Set([...named, ...known]);

  const unknown = [];
  current.rows.forEach((row, index) => {
    if (row.userEdited || settled.has(index)) return;
    unknown.push({ index, row });
  });
  const rows = unknown.map(({ row }) => ({
    name: row.name,
    amountText: row.amountText,
    currencyCode: row.currencyCode,
  }));
  const beforeNames = unknown.map(({ row }) => row.name);

  tidyingImport = true;
  setImportStatus('', '');
  updateImportTidyButton();

  const tidied = named.slice();

  // The marks run again on the renamed rows: a row that now looks recorded is
  // left out like one flagged at first read, and can be swiped back like any
  // other. Your names settle first, so the marks are right even if AI cannot
  // answer.
  const settle = () => {
    flagImportMatches();
    for (const index of tidied) {
      const row = current.rows[index];
      if (!row.match) continue;
      row.autoSkipped = true;
      row.included = false;
    }
    renderImportReview();
  };

  try {
    if (tidied.length > 0) settle();

    let asked = false;
    if (unknown.length > 0) {
      asked = true;
      const names = await aiTidy(settings, rows);
      if (pendingImport !== current) return;

      unknown.forEach(({ index, row }, at) => {
        const next = names[at];
        // A name the person changed while the answer was on its way is theirs.
        if (typeof next !== 'string' || row.name !== beforeNames[at]) return;
        if (row.userEdited) return;
        if (next === row.name.trim()) return;
        row.tidiedFrom = row.name;
        row.fromBook = false;
        row.name = next;
        tidied.push(index);
      });
    }

    settle();
    if (tidied.length === 0) {
      setImportStatus('Every name reads the same as it did.', '');
    } else if (asked) {
      setImportStatus(
        `Tidied ${tidied.length} name${tidied.length === 1 ? '' : 's'}. Check them before adding.`,
        'done',
      );
    } else {
      setImportStatus(
        `Named ${tidied.length} name${tidied.length === 1 ? '' : 's'} from your names. Check them before adding.`,
        'done',
      );
    }
  } catch (error) {
    if (pendingImport === current) setImportStatus(messageOf(error), 'error');
  } finally {
    tidyingImport = false;
    updateImportTidyButton();
  }
}

function importField(labelText, input, id, wide = false) {
  const field = document.createElement('div');
  field.className = wide ? 'field wide' : 'field';

  const label = document.createElement('label');
  label.htmlFor = id;
  label.textContent = labelText;

  input.id = id;
  field.append(label, input);
  return field;
}

function importRowElement(row, index) {
  const open = openImportRow === index;
  const ACTION_WIDTH = 104;
  const SWIPE_TOGGLE = 64;
  const el = document.createElement('div');
  el.className = 'import-item';
  el.dataset.index = String(index);
  if (open) el.classList.add('is-open');
  if (!row.included) el.classList.add('is-skipped');

  const swipe = document.createElement('div');
  swipe.className = 'import-swipe';
  const surface = document.createElement('div');
  surface.className = 'import-surface';
  const action = document.createElement('button');
  action.type = 'button';
  action.className = 'import-swipe-action';

  const summary = document.createElement('button');
  summary.type = 'button';
  summary.className = 'import-summary';
  summary.setAttribute('aria-expanded', String(open));

  const main = document.createElement('div');
  main.className = 'txn-main';

  const name = document.createElement('div');
  name.className = 'txn-name';
  const meta = document.createElement('div');
  meta.className = 'txn-meta';
  const tidied = document.createElement('div');
  tidied.className = 'import-tidy-note';
  tidied.hidden = true;
  const found = document.createElement('div');
  found.className = 'import-match';
  found.hidden = true;
  const amount = document.createElement('div');
  amount.className = 'txn-amount';
  const chevron = document.createElement('span');
  chevron.className = 'import-chevron';
  chevron.textContent = '›';
  chevron.setAttribute('aria-hidden', 'true');

  // Where the row sits under the finger: negative to the trailing action,
  // positive to the leading one. A row already left out only moves right.
  let rowOffset = 0;
  let startOffset = 0;
  let startX = 0;
  let startY = 0;
  let dragDx = 0;
  let axis = '';
  let pointerId = null;
  let lastSwipeAt = 0;

  const setOffset = (value, animate = true) => {
    rowOffset = value;
    swipe.classList.toggle('is-dragging', !animate);
    swipe.classList.toggle('is-trailing', rowOffset < 0);
    swipe.classList.toggle('is-leading', rowOffset > 0);
    surface.style.transform = rowOffset ? `translateX(${rowOffset}px)` : '';
  };

  const updateAction = () => {
    const label = row.name.trim() || 'this expense';
    action.textContent = row.included ? 'Leave out' : 'Add back';
    action.setAttribute(
      'aria-label',
      row.included
        ? `Leave out ${label} from the import`
        : `Add back ${label} to the import`,
    );
  };

  const currencyCode = row.currencyCode || currency();
  const updateSummary = () => {
    name.textContent = row.name.trim() || 'No merchant read';
    meta.textContent = row.included
      ? (row.date ? searchDayLabel(row.date) : 'No day read')
      : 'Left out';
    const cents = centsFromText(row.amountText);
    amount.textContent = Number.isInteger(cents) && cents > 0
      ? formatAmount(cents, currencyCode)
      : 'No amount';
    found.hidden = !row.match;
    found.textContent = row.match ? importMatchText(row, row.match) : '';
    tidied.hidden = !row.tidiedFrom;
    tidied.textContent = row.tidiedFrom
      ? `${row.fromBook ? 'Your name for' : 'Tidied from'} ${row.tidiedFrom}`
      : '';
    el.classList.toggle('has-match', Boolean(row.match));
    el.classList.toggle('is-skipped', !row.included);
    updateAction();
  };
  updateSummary();

  main.append(name, meta, tidied, found);
  summary.append(main, amount, chevron);

  const setIncluded = (included) => {
    row.included = included;
    row.autoSkipped = false;
    setImportStatus('', '');
    updateSummary();
    updateImportAddButton();
    setOffset(0);
  };

  summary.addEventListener('click', () => {
    // A drag that ended over the summary still sends a click. It is the swipe,
    // not a tap, and must not also open or close the editor.
    if (Date.now() - lastSwipeAt < 400) return;
    if (rowOffset !== 0) {
      setOffset(0);
      return;
    }

    const opening = openImportRow !== index;
    openImportRow = opening ? index : -1;
    setImportStatus('', '');
    renderImportReview();
    const item = els.importRows.querySelector(`[data-index="${index}"]`);
    if (!item) return;
    if (opening) item.scrollIntoView({ block: 'nearest' });
    const summaryButton = item.querySelector('.import-summary');
    if (summaryButton) summaryButton.focus({ preventScroll: true });
  });

  action.addEventListener('focus', () => {
    if (pointerId === null) setOffset(row.included ? -ACTION_WIDTH : ACTION_WIDTH);
  });
  action.addEventListener('click', () => {
    setIncluded(!row.included);
    if (document.activeElement === action) summary.focus({ preventScroll: true });
  });

  const beginSwipe = (event) => {
    if (event.isPrimary === false) return;
    if (event.button !== 0 && event.pointerType !== 'touch') return;
    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    startOffset = rowOffset;
    dragDx = 0;
    axis = '';
  };

  const moveSwipe = (event) => {
    if (pointerId === null || event.pointerId !== pointerId) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;

    if (!axis) {
      if (Math.abs(dx) < 7 && Math.abs(dy) < 7) return;
      axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (axis !== 'x') return;
      swipe.classList.add('is-dragging');
      try {
        summary.setPointerCapture(pointerId);
      } catch (error) {
        // A synthetic pointer, or a browser without capture, still drags.
      }
    }
    if (axis !== 'x') return;

    event.preventDefault();
    dragDx = dx;
    let next = startOffset + dx;
    if (row.included) next = Math.min(0, Math.max(-ACTION_WIDTH, next));
    else next = Math.max(0, Math.min(ACTION_WIDTH, next));
    setOffset(next, false);
  };

  const endSwipe = (event) => {
    if (pointerId === null || event.pointerId !== pointerId) return;
    const dragged = axis === 'x';
    const moved = dragDx;
    pointerId = null;
    axis = '';
    swipe.classList.remove('is-dragging');
    if (!dragged) return;

    lastSwipeAt = Date.now();
    if (row.included ? moved <= -SWIPE_TOGGLE : moved >= SWIPE_TOGGLE) {
      setIncluded(!row.included);
      return;
    }
    if (row.included) setOffset(rowOffset <= -20 ? -ACTION_WIDTH : 0);
    else setOffset(rowOffset >= 20 ? ACTION_WIDTH : 0);
  };

  const cancelSwipe = (event) => {
    if (pointerId === null || event.pointerId !== pointerId) return;
    pointerId = null;
    axis = '';
    setOffset(startOffset);
  };

  summary.addEventListener('pointerdown', beginSwipe);
  summary.addEventListener('pointermove', moveSwipe, { passive: false });
  summary.addEventListener('pointerup', endSwipe);
  summary.addEventListener('pointercancel', cancelSwipe);

  surface.append(summary);
  swipe.append(surface, action);
  el.append(swipe);
  if (!open) return el;

  const editor = document.createElement('div');
  editor.className = 'import-editor';

  const origin = document.createElement('span');
  origin.className = 'import-origin';
  const updateOrigin = () => {
    if (!row.date) {
      origin.textContent = `${currencyCode} · no day read`;
    } else if (row.date === row.originalDate) {
      origin.textContent = importDateMeta(row);
    } else {
      origin.textContent = `${currencyCode} · day set at review`;
    }
  };
  updateOrigin();
  editor.append(origin);

  // A change to the name, the day or the amount can make the row look like
  // something recorded, or stop it looking like it, so the marks move with it.
  const refreshEditedRow = () => {
    flagImportMatches();
    updateSummary();
    updateImportAddButton();
  };

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.value = row.name;
  nameInput.placeholder = 'No merchant read';
  nameInput.autocomplete = 'off';
  nameInput.addEventListener('input', () => {
    row.name = nameInput.value;
    row.tidiedFrom = '';
    row.fromBook = false;
    row.userEdited = true;
    refreshEditedRow();
  });
  const nameField = importField('What', nameInput, `import-name-${index}`, true);

  const dateInput = document.createElement('input');
  dateInput.type = 'date';
  dateInput.className = 'import-day';
  dateInput.value = row.date;
  const syncDate = () => {
    row.date = dateInput.value;
    updateOrigin();
    refreshEditedRow();
  };
  dateInput.addEventListener('input', syncDate);
  dateInput.addEventListener('change', syncDate);
  const dateField = importField('Day', dateInput, `import-day-${index}`);

  const amountInput = document.createElement('input');
  amountInput.type = 'text';
  amountInput.inputMode = 'decimal';
  amountInput.autocomplete = 'off';
  amountInput.className = 'import-amount';
  amountInput.value = row.amountText;
  amountInput.placeholder = '0.00';
  amountInput.addEventListener('input', () => {
    row.amountText = amountInput.value;
    refreshEditedRow();
  });
  const amountField = importField('Amount', amountInput, `import-amount-${index}`);

  const doneRow = document.createElement('div');
  doneRow.className = 'import-done';
  const done = document.createElement('button');
  done.type = 'button';
  done.className = 'link-button';
  done.textContent = 'Done';
  done.addEventListener('click', () => {
    openImportRow = -1;
    setImportStatus('', '');
    renderImportReview();
    const summaryButton = els.importRows.querySelector(`[data-index="${index}"] .import-summary`);
    if (summaryButton) summaryButton.focus();
  });
  doneRow.append(done);

  editor.append(nameField, dateField, amountField, doneRow);
  surface.append(editor);
  return el;
}

function renderImportReview() {
  els.importRows.textContent = '';
  if (!pendingImport) {
    updateImportAddButton();
    updateImportTidyButton();
    return;
  }

  if (openImportRow >= pendingImport.rows.length) openImportRow = -1;
  const list = document.createDocumentFragment();
  pendingImport.rows.forEach((row, index) => {
    list.append(importRowElement(row, index));
  });
  els.importRows.append(list);
  updateImportAddButton();
  updateImportTidyButton();
}

function openImportReview() {
  if (!pendingImport) return;
  openImportRow = -1;
  setImportStatus('', '');
  renderImportReview();
  if (!els.importSheet.open) els.importSheet.showModal();

  const held = pendingImport.rows.filter((row) => row.autoSkipped && row.match).length;
  if (held > 0) {
    setImportStatus(
      held === 1
        ? '1 row looks already recorded and is left out. Swipe right to add it anyway.'
        : `${held} rows look already recorded and are left out. Swipe right on a row to add it anyway.`,
    );
  }
}

els.importClose.addEventListener('click', () => {
  if (els.importSheet.open) els.importSheet.close();
});
els.importSheet.addEventListener('close', () => {
  const dismissed = Boolean(pendingImport);
  pendingImport = null;
  openImportRow = -1;
  if (dismissed) setStatus('Closed without adding the read rows.', '');
});

function saveImport() {
  if (!pendingImport) return;

  const current = pendingImport;
  const rows = [];
  let invalidIndex = -1;
  let invalidField = '';
  let invalidMessage = '';

  for (let index = 0; index < current.rows.length; index += 1) {
    const row = current.rows[index];
    if (!row.included) continue;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date)) {
      invalidIndex = index;
      invalidField = 'day';
      invalidMessage = `Pick a day for expense ${index + 1}.`;
      break;
    }

    const amountCents = centsFromText(row.amountText);
    if (!Number.isInteger(amountCents) || amountCents <= 0) {
      invalidIndex = index;
      invalidField = 'amount';
      invalidMessage = `Enter an amount for expense ${index + 1}.`;
      break;
    }

    rows.push({
      merchant: row.name.trim(),
      amountCents,
      currencyCode: row.currencyCode,
      date: row.date,
      dateSource: importDateSource(row),
    });
  }

  if (invalidIndex >= 0) {
    if (openImportRow !== invalidIndex) {
      openImportRow = invalidIndex;
      renderImportReview();
    }
    setImportStatus(invalidMessage, 'error');
    const input = els.importRows.querySelector(`[data-index="${invalidIndex}"] .import-${invalidField}`);
    if (input) input.focus();
    return;
  }
  if (rows.length === 0) return;

  const before = snapshot(ledger);

  // What you leave a name as when you add it is remembered on the phone, so
  // the next import knows it before the AI is asked. Changing a name back to
  // what was read forgets the old preference for it.
  let book = ledger.names || [];
  let learned = 0;
  for (const row of current.rows) {
    if (!row.included) continue;
    const raw = String(row.readName || '').trim();
    const name = row.name.trim();
    if (!raw || !name) continue;
    if (name !== raw) {
      if (nameFromBook(book, raw) !== name) learned += 1;
      book = rememberName(book, raw, name);
    } else {
      book = forgetName(book, raw);
    }
  }
  if (book !== (ledger.names || [])) ledger = { ...ledger, names: book };

  const result = addTransactions(ledger, rows);
  ledger = result.ledger;

  if (!commit()) {
    ledger = before;
    setImportStatus('This browser would not save the expenses. Nothing is being kept on this device.', 'error');
    return;
  }

  if (result.added.length > 0) {
    const newest = result.added.map((row) => row.date).filter(Boolean).sort().pop();
    if (newest) {
      selected = newest;
      view = { year: Number(newest.slice(0, 4)), month: Number(newest.slice(5, 7)) };
    }
  }

  const added = result.added.length;
  const skipped = result.skipped;
  renderAll();
  renderRaw(current.lines, current.readRows, current.inverted);

  pendingImport = null;
  openImportRow = -1;
  if (els.importSheet.open) els.importSheet.close();
  closeAdd();

  const parts = [`Added ${added} expense${added === 1 ? '' : 's'}`];
  if (skipped > 0) parts.push(`${skipped} already recorded`);
  if (learned > 0) parts.push(`${learned} name${learned === 1 ? '' : 's'} remembered`);
  setStatus(parts.join(' · '), added > 0 ? 'done' : '');

  if (added > 0) {
    showImportUndo(result.added);
  } else {
    offerUndo(null, parts.join(' · '));
  }
}

els.importAdd.addEventListener('click', saveImport);
els.importTidy.addEventListener('click', tidyImportNames);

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
  els.raw.open = false;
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

    renderRaw(lines, rows, prepared.inverted);

    if (rows.length === 0) {
      pendingImport = null;
      setStatus(`Read no transactions in ${seconds.toFixed(1)} s. Try a clearer screenshot of the Latest Transactions list.`, '');
      return;
    }

    pendingImport = {
      lines,
      readRows: rows,
      inverted: prepared.inverted,
      rows: rows.map((row) => ({
        name: row.merchant,
        readName: row.merchant,
        date: row.date || '',
        amountText: textFromCents(Math.round(row.amountCents)),
        currencyCode: row.currencyCode,
        originalDate: row.date || '',
        originalDateSource: row.dateSource || '',
        included: true,
        match: null,
        autoSkipped: false,
        tidiedFrom: '',
        fromBook: false,
        userEdited: false,
      })),
    };

    applyYourNames(pendingImport.rows);
    flagImportMatches(true);

    setStatus(`Read ${rows.length} row${rows.length === 1 ? '' : 's'} in ${seconds.toFixed(1)} s — check them before adding.`, '');
    openImportReview();
  } catch (error) {
    pendingImport = null;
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

function renderRaw(lines, readRows, inverted) {
  lastLines = lines;

  const list = document.createDocumentFragment();
  const dates = readRows.map((row) => row.dateSource).filter(Boolean);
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
let undoTimer = 0;

// Long enough to notice and reach, short enough that it never becomes furniture.
const UNDO_VISIBLE_MS = 8000;

function snapshot(current) {
  return JSON.parse(JSON.stringify(current));
}

function offerUndo(before, message) {
  undo = { ledger: before, message };
  renderUndo();
  // It sits in the day's card, so removing an income further down still brings
  // it into view rather than leaving it unseen above.
  els.undo.scrollIntoView({ block: 'nearest', behavior: 'smooth' });

  window.clearTimeout(undoTimer);
  undoTimer = window.setTimeout(dismissUndo, UNDO_VISIBLE_MS);
}

function dismissUndo() {
  window.clearTimeout(undoTimer);
  undo = null;
  renderUndo();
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
  openRow = null;
  const saved = commit();
  if (saved) {
    dismissUndo();
  } else {
    window.clearTimeout(undoTimer);
    undo = { ledger: null, message: 'This browser would not save the undo. Nothing is being kept on this device.' };
    renderUndo();
  }
  renderAll();
});

els.undoDismiss.addEventListener('click', () => { dismissUndo(); });

/* ---- Undo the whole screenshot import ---- */

// The rows a screenshot added, kept apart from the one-step undo above so they
// can still be taken back after the day is looked through or other rows change.
let lastImport = null;

function showImportUndo(added) {
  dismissUndo();
  lastImport = {
    fingerprints: added.map((row) => row.fingerprint),
    count: added.length,
  };
  renderImportUndo();
  els.importUndo.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function dismissImportUndo() {
  lastImport = null;
  renderImportUndo();
}

function renderImportUndo() {
  els.importUndo.hidden = !lastImport;
  if (!lastImport) return;
  const count = lastImport.count;
  els.importUndoText.textContent = `Imported ${count} expense${count === 1 ? '' : 's'} from a screenshot`;
  els.importUndoButton.hidden = false;
}

els.importUndoButton.addEventListener('click', () => {
  if (!lastImport) return;

  const keys = new Set(lastImport.fingerprints);
  const before = snapshot(ledger);
  const remaining = ledger.transactions.filter((transaction) => !keys.has(transaction.fingerprint));
  const removed = ledger.transactions.length - remaining.length;

  if (removed === 0) {
    dismissImportUndo();
    offerUndo(null, 'Those imported expenses are already gone.');
    return;
  }

  ledger = { ...ledger, transactions: remaining };
  editing = null;
  openRow = null;

  if (!commit()) {
    ledger = before;
    renderAll();
    els.importUndoText.textContent = 'This browser would not save the undo. Try again.';
    return;
  }

  dismissImportUndo();
  renderAll();
  offerUndo(before, `Removed ${removed} imported expense${removed === 1 ? '' : 's'}`);
});

els.importUndoDismiss.addEventListener('click', () => { dismissImportUndo(); });

/* ---------------------------------------------------------------------- *
 * The vault's automatic copy
 * ---------------------------------------------------------------------- */

// Kept here rather than with the buttons: this is the copy that happens on its
// own after a change, while the buttons that also save live on the Data page.
const VAULT_PUSH_DELAY = 2000;

let vault = loadVault();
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

/** Save a couple of seconds after the last change, so a burst is one write. */
function scheduleVaultPush() {
  if (!vault) return;
  window.clearTimeout(vaultTimer);
  vaultTimer = window.setTimeout(() => { pushVault(); }, VAULT_PUSH_DELAY);
}

/**
 * Copy the ledger to the vault after a change. Nothing here says what happened:
 * the card that does lives on the Data page, so the outcome is kept in the
 * vault's own settings for that page to show when it is opened.
 */
async function pushVault() {
  window.clearTimeout(vaultTimer);
  if (!vault) return;
  if (vaultBusy) {
    vaultAgain = true;
    return;
  }

  // An empty phone must never overwrite a vault that holds a ledger.
  if (isLedgerEmpty(ledger) && vault.lastSavedAt) return;

  vaultBusy = true;
  try {
    const backup = JSON.parse(backupToText(ledger, new Date()));
    const result = await vaultWrite(vault, backup);
    vault = { ...vault, lastSavedAt: result.savedAt, lastError: '' };
  } catch (error) {
    vault = { ...vault, lastError: messageOf(error) };
  } finally {
    saveVault(vault);
    vaultBusy = false;
    if (vaultAgain) {
      vaultAgain = false;
      scheduleVaultPush();
    }
  }
}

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
 * The field
 * ---------------------------------------------------------------------- */

/**
 * By day the panels are glass, and a glass panel shows the field under it. That
 * field is four colours taken from a wallpaper photo on the Data page, or the
 * stylesheet's own cream when none was taken. They are put on <html> so the day
 * theme reads them; the dark theme ignores them and paints black.
 *
 * The phone's status bar is told the same colour, so it does not sit a shade
 * away from the page under it.
 */
function applyField() {
  const field = loadField();
  const root = document.documentElement;

  if (!field) {
    for (const name of ['--field-base', '--field-a', '--field-b', '--field-c']) {
      root.style.removeProperty(name);
    }
    return;
  }

  root.style.setProperty('--field-base', field.base);
  root.style.setProperty('--field-a', field.a);
  root.style.setProperty('--field-b', field.b);
  root.style.setProperty('--field-c', field.c);

  const bar = document.querySelector('meta[name="theme-color"][media*="light"]');
  if (bar) bar.content = field.base;
}

/* ---------------------------------------------------------------------- *
 * Start
 * ---------------------------------------------------------------------- */

applyField();
renderAll();

if (vault) {
  // Anything changed while offline still gets out; an empty phone says so
  // instead of overwriting the vault.
  scheduleVaultPush();
}

if (!saveLedger(ledger)) {
  els.storageNote.textContent = 'This browser will not keep data for this site, so nothing will be remembered. Try a normal (not private) window.';
}
