/**
 * SumDay — getting the ledger out of the phone, and back in.
 *
 * Two ways out. Tab-separated rows paste straight into a spreadsheet, and a
 * JSON file can be restored later, on this phone or a new one. One way back:
 * restoring merges, so it can never wipe what is already here.
 *
 * Text in, text out: no DOM, no storage, no network, so the same functions run
 * under Node and are simple to port.
 */

import { addDays, dayDifference, fingerprintOf, isLedgerEmpty, mergeTransactions, shareOf } from './ledger.js';
import { buildLedgerIndex, indexedDayTotals } from './ledger-index.js';
import { accountIdOf } from './account.js';
import { cleanNames, mergeNames } from './names.js';

const APP = 'sumday';
const VERSION = 1;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/* ------------------------------------------------------------------------- *
 * Spreadsheet copy
 * ------------------------------------------------------------------------- */

/**
 * One row per transaction, oldest first.
 * Amount is your part of the charge and Charged is the whole card amount.
 * Money out is negative, so an Amount column sums to the net of the period.
 */
export function transactionsToTsv(transactions = []) {
  const rows = [['Date', 'Merchant', 'Amount', 'Charged', 'Currency', 'Read from'].join('\t')];

  for (const transaction of sortedByDate(transactions)) {
    const charged = Math.round(Number(transaction.amountCents) || 0);
    rows.push([
      clean(transaction.date),
      clean(transaction.merchant),
      money(-shareOf(transaction)),
      money(-charged),
      clean(transaction.currencyCode || ''),
      clean(transaction.dateSource || ''),
    ].join('\t'));
  }
  return rows.join('\n');
}

/**
 * One row per day from the first day with activity to the last, so a
 * spreadsheet shows the quiet days too.
 */
export function dailyTotalsToTsv(entries = {}) {
  const header = ['Date', 'In', 'Out', 'Net'].join('\t');
  const range = activityRange(entries);
  if (!range) return header;

  const rows = [header];
  const span = dayDifference(range.from, range.to);
  let key = range.from;

  const index = buildLedgerIndex(entries);
  for (let offset = 0; offset <= span; offset += 1) {
    const totals = indexedDayTotals(index, key);
    rows.push([
      key,
      money(totals.incomeCents),
      money(totals.expenseCents),
      money(totals.netCents),
    ].join('\t'));
    key = addDays(key, 1);
  }
  return rows.join('\n');
}

/* ------------------------------------------------------------------------- *
 * Backup file
 * ------------------------------------------------------------------------- */

/** The backup as plain data: what goes into the file. */
export function buildBackup(entries = {}, exportedAt = new Date()) {
  return {
    app: APP,
    version: VERSION,
    exportedAt: (exportedAt instanceof Date ? exportedAt : new Date(exportedAt)).toISOString(),
    accountId: accountIdOf(entries),
    transactions: entries.transactions || [],
    incomes: entries.incomes || [],
    spreads: entries.spreads || [],
    names: cleanNames(entries.names),
  };
}

export function backupToText(entries = {}, exportedAt = new Date()) {
  return JSON.stringify(buildBackup(entries, exportedAt), null, 2);
}

/**
 * Read a backup file's text. Throws a TypeError with a plain message when the
 * text is not one; otherwise returns the entries it could make sense of.
 *
 * @returns {{accountId: string, transactions: object[], incomes: object[], spreads: object[], names: object[]}}
 */
export function readBackup(text) {
  let parsed;
  try {
    parsed = JSON.parse(String(text));
  } catch (error) {
    throw new TypeError('That file is not readable as JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || parsed.app !== APP) {
    throw new TypeError('That is not a SumDay backup.');
  }
  if (!Array.isArray(parsed.transactions)) {
    throw new TypeError('That backup has no transactions in it.');
  }

  return {
    accountId: accountIdOf(parsed),
    transactions: parsed.transactions.map(keepTransaction).filter(Boolean),
    incomes: periodEntries(parsed.incomes),
    spreads: periodEntries(parsed.spreads),
    names: cleanNames(parsed.names),
  };
}

/** The entries that cover a run of days, kept only when they make sense. */
function periodEntries(list) {
  return (Array.isArray(list) ? list : []).map(keepPeriod).filter(Boolean);
}

/**
 * Put a backup back into a ledger without losing what is already there:
 * transactions are matched on their fingerprint, and incomes and spread
 * expenses on their id, so restoring the same file twice adds nothing.
 *
 * The account id belongs to the ledger, not to the file. A ledger with
 * nothing in it takes the backup's account id, so a phone moving to another
 * phone is still the same account; a ledger that already holds something
 * keeps its own id, and the rows that were added join it.
 */
export function mergeBackup(current = {}, incoming = {}) {
  const mergedTransactions = mergeTransactions(current.transactions || [], incoming.transactions || []);

  const incomes = mergePeriods(current.incomes || [], incoming.incomes || [], 'i');
  const spreads = mergePeriods(current.spreads || [], incoming.spreads || [], 's');
  const names = mergeNames(current.names || [], incoming.names || []);

  const accountId = isLedgerEmpty(current)
    ? (accountIdOf(incoming) || accountIdOf(current))
    : (accountIdOf(current) || accountIdOf(incoming));

  const ledger = {
    ...current,
    transactions: mergedTransactions.transactions,
    incomes: incomes.merged,
    spreads: spreads.merged,
  };
  if (names.names.length > 0) ledger.names = names.names;
  if (accountId) ledger.accountId = accountId;

  return {
    ledger,
    addedTransactions: mergedTransactions.added.length,
    skippedTransactions: mergedTransactions.skipped,
    addedIncomes: incomes.added.length,
    skippedIncomes: (incoming.incomes || []).length - incomes.added.length,
    addedSpreads: spreads.added.length,
    skippedSpreads: (incoming.spreads || []).length - spreads.added.length,
    addedNames: names.added.length,
    skippedNames: cleanNames(incoming.names).length - names.added.length,
  };
}

/**
 * Entries that cover a run of days are matched on their id. One with no id is
 * given one built from what it says, which is the same for the same file, so a
 * restore without ids still adds nothing the second time.
 */
function mergePeriods(current, incoming, prefix) {
  const known = new Set(current.map((entry) => entry.id));
  const added = [];
  for (const entry of incoming) {
    const id = entry.id || `${prefix}${entry.startsOn}-${entry.amountCents}-${entry.coversDays}`;
    if (known.has(id)) continue;
    known.add(id);
    added.push({ ...entry, id });
  }
  return { merged: current.concat(added), added };
}

/* ------------------------------------------------------------------------- *
 * Small helpers
 * ------------------------------------------------------------------------- */

/** The first and last day anything happens on, or null when the ledger is empty. */
function activityRange(entries) {
  let from = '';
  let to = '';
  function include(first, last = first) {
    if (!from || first < from) from = first;
    if (last > to) to = last;
  }
  for (const transaction of entries.transactions || []) {
    if (DAY_RE.test(transaction.date)) include(transaction.date);
  }
  for (const list of [entries.incomes, entries.spreads]) {
    for (const entry of list || []) {
      if (DAY_RE.test(entry.startsOn)) include(entry.startsOn, addDays(entry.startsOn, Math.max(1, Math.round(entry.coversDays || 1)) - 1));
    }
  }
  return from ? { from, to } : null;
}

function sortedByDate(transactions) {
  return transactions.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

/** 2450 -> "-24.50"; -830 -> "-8.30". */
function money(cents) {
  return (Math.round(cents) / 100).toFixed(2);
}

/** A spreadsheet cell: no tabs, no newlines. */
function clean(value) {
  return String(value == null ? '' : value).replace(/[\t\r\n]+/g, ' ').trim();
}

function keepTransaction(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (!DAY_RE.test(String(entry.date))) return null;

  const amountCents = Number(entry.amountCents);
  if (!Number.isFinite(amountCents)) return null;

  const merchant = typeof entry.merchant === 'string' ? entry.merchant : '';
  const date = String(entry.date);
  const fingerprint = typeof entry.fingerprint === 'string' && entry.fingerprint
    ? entry.fingerprint
    : fingerprintOf({ date, merchant, amountCents: Math.round(amountCents) });

  const kept = {
    merchant,
    amountCents: Math.round(amountCents),
    currencyCode: typeof entry.currencyCode === 'string' ? entry.currencyCode : '',
    date,
    dateSource: typeof entry.dateSource === 'string' ? entry.dateSource : '',
    fingerprint,
  };

  // Keep a share only when it is a real part of the charge; a whole charge carries none.
  const share = entry.shareCents;
  if (Number.isInteger(share) && share >= 0 && share < kept.amountCents) kept.shareCents = share;
  return kept;
}

function keepPeriod(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (!DAY_RE.test(String(entry.startsOn))) return null;

  const amountCents = Number(entry.amountCents);
  if (!Number.isFinite(amountCents)) return null;

  return {
    id: typeof entry.id === 'string' ? entry.id : '',
    startsOn: String(entry.startsOn),
    amountCents: Math.round(amountCents),
    coversDays: Math.max(1, Math.round(Number(entry.coversDays) || 1)),
    label: typeof entry.label === 'string' ? entry.label : '',
  };
}


/**
 * "Restored 5 transactions, 1 income and 2 spread expenses, 3 already here."
 * The words for what a restore did, for both the Data page and if the app ever
 * brings one back itself.
 */
export function restoredMessage(result) {
  const addedNames = result.addedNames || 0;
  const names = addedNames > 0
    ? ` and ${addedNames} name${addedNames === 1 ? '' : 's'}`
    : '';
  const skipped = (result.skippedTransactions || 0) + (result.skippedIncomes || 0)
    + (result.skippedSpreads || 0) + (result.skippedNames || 0);
  const incomes = `${result.addedIncomes} income${result.addedIncomes === 1 ? '' : 's'}`;
  const spreads = `${result.addedSpreads} spread expense${result.addedSpreads === 1 ? '' : 's'}`;
  return `Restored ${result.addedTransactions} transaction${result.addedTransactions === 1 ? '' : 's'}, `
    + `${incomes} and ${spreads}${names}`
    + `${skipped ? `, ${skipped} already here` : ''}.`;
}
