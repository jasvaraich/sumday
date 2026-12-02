/**
 * Node test for hand-added rows and amount edits — no browser needed:
 *
 *     node --test tests/
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { addManualTransaction, setAmounts } from '../storage.js';
import { MANUAL_DATE_SOURCE, dayTotals, mergeTransactions, shareOf } from '../ledger.js';

const EMPTY = { version: 1, transactions: [], incomes: [] };

test('a hand-added expense lands on its day, in CAD, and says it was added by hand', () => {
  const { ledger, transaction } = addManualTransaction(EMPTY, {
    date: '2026-09-22',
    merchant: 'Coffee',
    amountCents: 450,
  });
  assert.equal(transaction.currencyCode, 'CAD');
  assert.equal(transaction.dateSource, MANUAL_DATE_SOURCE);
  assert.equal(transaction.merchant, 'Coffee');
  assert.equal(dayTotals('2026-09-22', ledger).expenseCents, 450);
});

test('an expense with no name is stored as Expense', () => {
  const { transaction } = addManualTransaction(EMPTY, { date: '2026-09-22', merchant: '   ', amountCents: 450 });
  assert.equal(transaction.merchant, 'Expense');
});

test('two identical hand-added expenses both stay', () => {
  const first = addManualTransaction(EMPTY, { date: '2026-09-24', merchant: 'Coffee', amountCents: 450 });
  const second = addManualTransaction(first.ledger, { date: '2026-09-24', merchant: 'Coffee', amountCents: 450 });

  assert.equal(second.ledger.transactions.length, 2);
  assert.notEqual(second.transaction.fingerprint, first.transaction.fingerprint);
  assert.equal(dayTotals('2026-09-24', second.ledger).expenseCents, 900);
});

test('an expense of nothing, or on no day, is refused', () => {
  assert.throws(() => addManualTransaction(EMPTY, { date: '2026-09-24', amountCents: 0 }), TypeError);
  assert.throws(() => addManualTransaction(EMPTY, { date: 'someday', amountCents: 450 }), TypeError);
});

test('an amount edit reaches the day, and the fingerprint survives it', () => {
  const imported = mergeTransactions([], [
    {
      merchant: 'Harbour Tickets',
      amountCents: 2450,
      currencyCode: 'CAD',
      date: '2026-09-24',
      dateSource: '3 hours ago',
    },
  ]);
  const ledger = { version: 1, transactions: imported.transactions, incomes: [] };
  const fingerprint = imported.transactions[0].fingerprint;

  const edited = setAmounts(ledger, fingerprint, 1800, 900);
  assert.equal(dayTotals('2026-09-24', edited).expenseCents, 900, 'only your part counts');
  assert.equal(edited.transactions[0].amountCents, 1800, 'the charge itself was corrected');
  assert.equal(shareOf(edited.transactions[0]), 900);
  assert.equal(edited.transactions[0].fingerprint, fingerprint, 'the row keeps its identity');
});

test('re-importing the same screenshot after an edit adds nothing', () => {
  const rows = [{
    merchant: 'Harbour Tickets',
    amountCents: 2450,
    currencyCode: 'CAD',
    date: '2026-09-24',
    dateSource: '3 hours ago',
  }];
  const first = mergeTransactions([], rows);
  const edited = setAmounts(
    { version: 1, transactions: first.transactions, incomes: [] },
    first.transactions[0].fingerprint,
    1800,
    900,
  );

  assert.equal(mergeTransactions(edited.transactions, rows).added.length, 0);
});
