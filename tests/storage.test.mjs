/**
 * Node test for hand-added rows and amount edits — no browser needed:
 *
 *     node --test tests/
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { addManualTransaction, setAmounts, addIncome, updateIncome, addSpread, updateSpread, removeSpread } from '../storage.js';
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

test('a spread expense divides over its days, and goes when it is removed', () => {
  const { ledger, spread } = addSpread(EMPTY, {
    startsOn: '2026-09-01',
    amountCents: 120000,
    coversDays: 30,
    label: 'Rent',
  });
  assert.equal(spread.coversDays, 30);
  assert.equal(dayTotals('2026-09-15', ledger).expenseCents, 4000);

  const without = removeSpread(ledger, spread.id);
  assert.equal(dayTotals('2026-09-15', without).expenseCents, 0);
});

test('a spread expense with no days still covers one day', () => {
  const { ledger, spread } = addSpread(EMPTY, { startsOn: '2026-09-01', amountCents: 500, coversDays: 0, label: '' });
  assert.equal(spread.coversDays, 1);
  assert.equal(dayTotals('2026-09-01', ledger).expenseCents, 500);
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


test('an edited income moves its slices to the days it now covers', () => {
  const added = addIncome(EMPTY, {
    startsOn: '2026-09-01',
    amountCents: 140000,
    coversDays: 14,
    label: 'Pay',
  });
  const edited = updateIncome(added.ledger, added.income.id, {
    startsOn: '2026-09-08',
    amountCents: 140000,
    coversDays: 14,
    label: 'Pay',
  });

  assert.equal(edited.incomes.length, 1, 'an edit does not add a second cheque');
  assert.equal(edited.incomes[0].id, added.income.id, 'the cheque keeps its identity');
  assert.equal(dayTotals('2026-09-01', edited).incomeCents, 0, 'the day it covered before is free');
  assert.equal(dayTotals('2026-09-08', edited).incomeCents, 10000, 'the new days carry a share');
});

test('an edited spread expense moves its slices, and a bad edit is refused', () => {
  const added = addSpread(EMPTY, {
    startsOn: '2026-09-01',
    amountCents: 120000,
    coversDays: 30,
    label: 'Rent',
  });
  const edited = updateSpread(added.ledger, added.spread.id, {
    startsOn: '2026-10-01',
    amountCents: 60000,
    coversDays: 30,
    label: 'Rent',
  });

  assert.equal(dayTotals('2026-09-15', edited).expenseCents, 0, 'the old days are free');
  assert.equal(dayTotals('2026-10-15', edited).expenseCents, 2000, 'the new days carry the slice');
  assert.throws(() => updateSpread(added.ledger, added.spread.id, {
    startsOn: '2026-10-01',
    amountCents: 0,
    coversDays: 30,
  }), TypeError);
});
