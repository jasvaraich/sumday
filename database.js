/**
 * SumDay — the same ledger as rows a database can hold.
 *
 * The phone keeps one JSON document; a database keeps rows in tables. This
 * is the one place that turns the document (or a backup file read back with
 * readBackup) into those rows, so the move later is an import of this output
 * and nothing else changes in the pages.
 *
 * Every row carries the account it belongs to and an id that never changes,
 * so importing the same export twice leaves the tables as importing it once:
 * a transaction's id is its fingerprint — the day, merchant and amount it was
 * first read with, which an edit of the amount never changes — and an income
 * or spread expense carries the id it was given when it was added. Amounts
 * are whole cents; a transaction's shareCents is always your part of the
 * charge, the number the day totals count.
 *
 * Data in, data out: no DOM, no storage, no network, so the same functions
 * run under Node and the loader can use them as they are.
 */

import { accountIdOf } from './account.js';
import { fingerprintOf, shareOf } from './ledger.js';

const APP = 'sumday';
const VERSION = 1;

/**
 * The ledger as the rows for one export.
 *
 * @param {{accountId?: string, transactions?: object[], incomes?: object[], spreads?: object[]}} entries
 * @param {Date|string} [exportedAt]
 * @returns {{app: string, version: number, accountId: string, exportedAt: string,
 *            transactions: object[], incomes: object[], spreads: object[]}}
 */
export function databaseRows(entries = {}, exportedAt = new Date()) {
  const accountId = accountIdOf(entries);
  const at = (exportedAt instanceof Date ? exportedAt : new Date(exportedAt)).toISOString();

  return {
    app: APP,
    version: VERSION,
    accountId,
    exportedAt: at,
    transactions: (entries.transactions || []).map((row) => transactionRow(accountId, row)),
    incomes: (entries.incomes || []).map((row) => periodRow(accountId, row, 'i')),
    spreads: (entries.spreads || []).map((row) => periodRow(accountId, row, 's')),
  };
}

function transactionRow(accountId, row) {
  const date = String(row.date || '');
  const merchant = typeof row.merchant === 'string' ? row.merchant : '';
  const amountCents = Math.round(Number(row.amountCents) || 0);

  return {
    accountId,
    id: typeof row.fingerprint === 'string' && row.fingerprint
      ? row.fingerprint
      : fingerprintOf({ date, merchant, amountCents }),
    date,
    merchant,
    amountCents,
    shareCents: shareOf({ amountCents, shareCents: row.shareCents }),
    currencyCode: typeof row.currencyCode === 'string' ? row.currencyCode : '',
    dateSource: typeof row.dateSource === 'string' ? row.dateSource : '',
  };
}

function periodRow(accountId, row, prefix) {
  const startsOn = String(row.startsOn || '');
  const amountCents = Math.round(Number(row.amountCents) || 0);
  const coversDays = Math.max(1, Math.round(Number(row.coversDays) || 1));

  return {
    accountId,
    // The same id a restore gives a row saved without one, so it is the same
    // row down both paths.
    id: typeof row.id === 'string' && row.id
      ? row.id
      : `${prefix}${startsOn}-${amountCents}-${coversDays}`,
    startsOn,
    amountCents,
    coversDays,
    label: typeof row.label === 'string' ? row.label : '',
  };
}
