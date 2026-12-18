/**
 * Node test for the account id and the rows a database will take — no browser:
 *
 *     node --test tests/
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { newId, accountIdOf } from '../account.js';
import { databaseRows } from '../database.js';
import { backupToText, readBackup, mergeBackup } from '../backup.js';
import { mergeTransactions } from '../ledger.js';
import { addIncome, addSpread, setAmounts } from '../storage.js';

const ACCOUNT = 'a1b2c3d4-0000-4000-8000-1234567890ab';

function importedLedger() {
  const rows = mergeTransactions([], [
    {
      merchant: 'Harbour Tickets',
      amountCents: 2450,
      currencyCode: 'CAD',
      date: '2026-09-24',
      dateSource: '3 hours ago',
    },
  ]);
  return { version: 1, accountId: ACCOUNT, transactions: rows.transactions, incomes: [], spreads: [] };
}

test('two ids made on one device are different, and none is empty', () => {
  const ids = new Set();
  for (let index = 0; index < 50; index += 1) {
    const id = newId();
    assert.equal(typeof id, 'string');
    assert.ok(id.length > 0, 'an id is never empty');
    ids.add(id);
  }
  assert.equal(ids.size, 50, 'no two rows are handed the same id');
  assert.notEqual(newId('i'), newId('i'));
  assert.ok(newId('i').startsWith('i_'));
});

test('an account id is kept only when it is a string with something in it', () => {
  assert.equal(accountIdOf({ accountId: ` ${ACCOUNT} ` }), ACCOUNT);
  assert.equal(accountIdOf({ accountId: '' }), '');
  assert.equal(accountIdOf({ accountId: 42 }), '');
  assert.equal(accountIdOf({}), '');
  assert.equal(accountIdOf(null), '');
});

test('every row carries the account it belongs to and its own stable id', () => {
  const ledger = importedLedger();
  const withIncome = addIncome(ledger, {
    startsOn: '2026-09-18', amountCents: 140000, coversDays: 14, label: 'Pay',
  });
  const withSpread = addSpread(withIncome.ledger, {
    startsOn: '2026-09-01', amountCents: 120000, coversDays: 30, label: 'Rent',
  });

  const export1 = databaseRows(withSpread.ledger, new Date('2026-12-20T12:00:00Z'));
  const export2 = databaseRows(withSpread.ledger, new Date('2026-12-21T08:30:00Z'));

  for (const row of [...export1.transactions, ...export1.incomes, ...export1.spreads]) {
    assert.equal(row.accountId, ACCOUNT, 'the row knows whose it is');
    assert.ok(row.id, 'the row has an id to be found by');
  }
  assert.deepEqual(export1.transactions, export2.transactions, 'exporting again makes the same transaction rows');
  assert.deepEqual(export1.incomes, export2.incomes, 'and the same income rows');
  assert.deepEqual(export1.spreads, export2.spreads, 'and the same spread rows');

  assert.equal(export1.transactions.length, 1);
  assert.equal(export1.incomes.length, 1);
  assert.equal(export1.spreads.length, 1);
  assert.equal(export1.incomes[0].id, withIncome.income.id);
  assert.equal(export1.spreads[0].id, withSpread.spread.id);
});

test('an amount edit moves the numbers and leaves the row id alone', () => {
  const ledger = importedLedger();
  const before = databaseRows(ledger).transactions[0];

  const edited = setAmounts(ledger, before.id, 1800, 900);
  const after = databaseRows(edited).transactions[0];

  assert.equal(after.id, before.id, 'the same row, found by the same id');
  assert.equal(after.amountCents, 1800, 'the charge is the new one');
  assert.equal(after.shareCents, 900, 'your part is the new one');
});

test('a shared charge keeps your part in the row, and a whole one keeps the full charge', () => {
  const ledger = importedLedger();
  const id = ledger.transactions[0].fingerprint;

  const shared = databaseRows(setAmounts(ledger, id, 2450, 1000)).transactions[0];
  assert.equal(shared.amountCents, 2450, 'the charge is untouched');
  assert.equal(shared.shareCents, 1000, 'what the ledger counts is your part');

  const whole = databaseRows(ledger).transactions[0];
  assert.equal(whole.shareCents, 2450, 'your part of an unshared charge is the whole charge');
});

test('a backup carries the account, and a phone with nothing takes it', () => {
  const ledger = addSpread(importedLedger(), {
    startsOn: '2026-09-01', amountCents: 120000, coversDays: 30, label: 'Rent',
  }).ledger;

  const incoming = readBackup(backupToText(ledger, new Date('2026-12-20T12:00:00Z')));
  assert.equal(incoming.accountId, ACCOUNT);

  const fresh = mergeBackup({ version: 1, accountId: newId(), transactions: [], incomes: [], spreads: [] }, incoming);
  assert.equal(fresh.ledger.accountId, ACCOUNT, 'the empty phone is the same account as the backup');
  assert.equal(fresh.addedTransactions, 1);
  assert.equal(fresh.addedSpreads, 1);
});

test('a phone that already holds a ledger keeps its own account, and a row without an id gets one', () => {
  const own = 'b9b8b7b6-0000-4000-8000-abcdefabcdef';
  const current = {
    version: 1,
    accountId: own,
    transactions: [{ date: '2026-09-20', merchant: 'Coffee', amountCents: 450, fingerprint: 'f1' }],
    incomes: [],
    spreads: [],
  };

  const incoming = readBackup(JSON.stringify({
    app: 'sumday',
    accountId: ACCOUNT,
    transactions: [],
    incomes: [{ startsOn: '2026-09-18', amountCents: 140000, coversDays: 14, label: 'Pay' }],
  }));
  const merged = mergeBackup(current, incoming);

  assert.equal(merged.ledger.accountId, own, 'the rows join this account, not the backup’s');
  assert.equal(merged.addedIncomes, 1);

  const row = databaseRows(merged.ledger).incomes[0];
  assert.equal(row.accountId, own);
  assert.equal(row.id, 'i2026-09-18-140000-14', 'the id the restore gave it is the id it keeps');
});
