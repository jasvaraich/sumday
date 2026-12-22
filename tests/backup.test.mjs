/**
 * Node test for the backup and spreadsheet copy — no browser needed:
 *
 *     node --test tests/
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  transactionsToTsv,
  dailyTotalsToTsv,
  backupToText,
  readBackup,
  mergeBackup,
  restoredMessage,
} from '../backup.js';

const LEDGER = {
  version: 1,
  transactions: [
    {
      merchant: 'Harbour Tickets',
      amountCents: 2450,
      currencyCode: 'CAD',
      date: '2026-09-24',
      dateSource: '3 hours ago',
      fingerprint: '2026-09-24|Harbour Tickets|2450|0',
    },
  ],
  incomes: [
    { id: 'i1', startsOn: '2026-09-18', amountCents: 140000, coversDays: 14, label: 'Pay' },
  ],
};

test('the spreadsheet copy has a header and one row per transaction', () => {
  const lines = transactionsToTsv(LEDGER.transactions).split('\n');
  assert.equal(lines[0], 'Date\tMerchant\tAmount\tCharged\tCurrency\tRead from');
  assert.equal(lines[1], '2026-09-24\tHarbour Tickets\t-24.50\t-24.50\tCAD\t3 hours ago');
  assert.equal(lines.length, 2);
});

test('a shared row shows your part as Amount and the full charge beside it', () => {
  const shared = { ...LEDGER.transactions[0], shareCents: 1000 };
  const line = transactionsToTsv([shared]).split('\n')[1];
  assert.equal(line, '2026-09-24\tHarbour Tickets\t-10.00\t-24.50\tCAD\t3 hours ago');
});

test('the daily totals run from the first day to the last, quiet days included', () => {
  const lines = dailyTotalsToTsv(LEDGER).split('\n');
  assert.equal(lines[0], 'Date\tIn\tOut\tNet');
  assert.equal(lines.length, 15, 'fourteen days plus the header');
  assert.equal(lines[1], '2026-09-18\t100.00\t0.00\t100.00');
  assert.ok(lines.includes('2026-09-24\t100.00\t24.50\t75.50'), 'the day of the purchase');
  assert.equal(lines[lines.length - 1], '2026-10-01\t100.00\t0.00\t100.00');
});

test('a backup survives the round trip', () => {
  const incoming = readBackup(backupToText(LEDGER));
  assert.equal(incoming.transactions.length, 1);
  assert.equal(incoming.incomes.length, 1);

  const restored = mergeBackup({ version: 1, transactions: [], incomes: [] }, incoming);
  assert.equal(restored.addedTransactions, 1);
  assert.equal(restored.addedIncomes, 1);
  assert.deepEqual(restored.ledger.transactions, LEDGER.transactions);
  assert.deepEqual(restored.ledger.incomes, LEDGER.incomes);
});

test('restoring the same backup twice adds nothing the second time', () => {
  const incoming = readBackup(backupToText(LEDGER));
  const first = mergeBackup({ version: 1, transactions: [], incomes: [] }, incoming);
  const second = mergeBackup(first.ledger, incoming);

  assert.equal(second.addedTransactions, 0);
  assert.equal(second.addedIncomes, 0);
  assert.equal(second.skippedTransactions, 1);
  assert.equal(second.skippedIncomes, 1);
  assert.equal(second.ledger.transactions.length, 1);
  assert.equal(second.ledger.incomes.length, 1);
});

test('the daily totals cover the days a spread expense runs over', () => {
  const lines = dailyTotalsToTsv({
    spreads: [{ id: 's1', startsOn: '2026-09-01', amountCents: 3000, coversDays: 3, label: 'Rent' }],
  }).split('\n');
  assert.equal(lines.length, 4, 'three days plus the header');
  assert.equal(lines[1], '2026-09-01\t0.00\t10.00\t-10.00');
  assert.equal(lines[3], '2026-09-03\t0.00\t10.00\t-10.00');
});

test('a spread expense survives a backup and restores once', () => {
  const source = {
    ...LEDGER,
    spreads: [{ id: 's1', startsOn: '2026-09-01', amountCents: 120000, coversDays: 30, label: 'Rent' }],
  };
  const incoming = readBackup(backupToText(source));
  assert.equal(incoming.spreads.length, 1);

  const first = mergeBackup({ version: 1, transactions: [], incomes: [], spreads: [] }, incoming);
  assert.equal(first.addedSpreads, 1);

  const second = mergeBackup(first.ledger, incoming);
  assert.equal(second.addedSpreads, 0);
  assert.equal(second.skippedSpreads, 1);
  assert.equal(second.ledger.spreads.length, 1);
});

test('a file that is not a backup is refused, with a reason', () => {
  assert.throws(() => readBackup('not json'), /JSON/);
  assert.throws(() => readBackup('{"hello":true}'), /SumDay backup/);
});

test('a transaction with no readable day is dropped rather than kept', () => {
  const incoming = readBackup(JSON.stringify({
    app: 'sumday',
    transactions: [
      { date: 'someday', merchant: 'X', amountCents: 100 },
      { date: '2026-09-24', merchant: 'Y', amountCents: 200 },
    ],
    incomes: [],
  }));
  assert.equal(incoming.transactions.length, 1);
  assert.equal(incoming.transactions[0].merchant, 'Y');
});


test('a shared row keeps your part through a backup', () => {
  const shared = { ...LEDGER.transactions[0], shareCents: 1000 };
  const incoming = readBackup(backupToText({ transactions: [shared], incomes: [] }));
  assert.equal(incoming.transactions[0].shareCents, 1000);
  assert.equal(incoming.transactions[0].amountCents, 2450, 'the charge is untouched');
});

test('a share that does not fit its charge is dropped on restore', () => {
  const incoming = readBackup(JSON.stringify({
    app: 'sumday',
    transactions: [{ date: '2026-09-24', merchant: 'X', amountCents: 500, shareCents: 900 }],
    incomes: [],
  }));
  assert.equal(incoming.transactions[0].shareCents, undefined);
});


test('the words for what a restore did count every kind it added', () => {
  assert.equal(
    restoredMessage({
      addedTransactions: 5, addedIncomes: 1, addedSpreads: 1,
      skippedTransactions: 0, skippedIncomes: 0, skippedSpreads: 0,
    }),
    'Restored 5 transactions, 1 income and 1 spread expense.',
  );
  assert.equal(
    restoredMessage({
      addedTransactions: 0, addedIncomes: 0, addedSpreads: 0,
      skippedTransactions: 2, skippedIncomes: 0, skippedSpreads: 0,
    }),
    'Restored 0 transactions, 0 incomes and 0 spread expenses, 2 already here.',
  );
});

test('a backup carries the account id it was made from', () => {
  const source = { ...LEDGER, accountId: 'acct-mine' };
  const text = backupToText(source, new Date('2026-09-24T12:00:00Z'));
  assert.equal(JSON.parse(text).accountId, 'acct-mine');
  assert.equal(readBackup(text).accountId, 'acct-mine');
});

test('a ledger that already holds something keeps its own account id when another arrives', () => {
  const current = { ...LEDGER, accountId: 'acct-mine' };
  const incoming = readBackup(JSON.stringify({
    app: 'sumday',
    accountId: 'acct-theirs',
    transactions: [{ date: '2026-09-25', merchant: 'Tea', amountCents: 300 }],
    incomes: [],
  }));

  const merged = mergeBackup(current, incoming);
  assert.equal(merged.ledger.accountId, 'acct-mine');
  assert.equal(merged.addedTransactions, 1);
});

test('a name book survives a backup and restores once', () => {
  const source = {
    ...LEDGER,
    names: [{ key: 'ph', name: 'Pizza Hut', from: 'PH $28-00' }],
  };
  const incoming = readBackup(backupToText(source));
  assert.deepEqual(incoming.names, [{ key: 'ph', name: 'Pizza Hut', from: 'PH $28-00' }]);

  const first = mergeBackup({ version: 1, transactions: [], incomes: [], spreads: [] }, incoming);
  assert.equal(first.addedNames, 1);
  assert.deepEqual(first.ledger.names, incoming.names);

  const second = mergeBackup(first.ledger, incoming);
  assert.equal(second.addedNames, 0);
  assert.equal(second.skippedNames, 1);
});

test('the words for what a restore did count names too', () => {
  assert.equal(
    restoredMessage({
      addedTransactions: 0, addedIncomes: 0, addedSpreads: 0, addedNames: 2,
      skippedTransactions: 0, skippedIncomes: 0, skippedSpreads: 0, skippedNames: 1,
    }),
    'Restored 0 transactions, 0 incomes and 0 spread expenses and 2 names, 1 already here.',
  );
});

test('a backup saved before account ids are here still restores, and leaves the account alone', () => {
  const current = { version: 1, accountId: 'acct-mine', transactions: [], incomes: [] };
  const incoming = readBackup(JSON.stringify({
    app: 'sumday',
    transactions: [{ date: '2026-09-25', merchant: 'Tea', amountCents: 300 }],
    incomes: [],
  }));

  const merged = mergeBackup(current, incoming);
  assert.equal(merged.ledger.accountId, 'acct-mine');
  assert.equal(merged.addedTransactions, 1);
});
