/**
 * Node tests for the derived day and search indexes — no browser needed:
 *
 *     node --test tests/
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  addDays,
  dayKeyOf,
  dayTotals,
  monthTotals,
  weekTotals,
  incomeShare,
  expenseShare,
} from '../ledger.js';
import {
  buildLedgerIndex,
  indexedDayEntries,
  indexedDayTotals,
  indexedMonthTotals,
  indexedWeekTotals,
  normaliseSearchText,
} from '../ledger-index.js';

const LEDGER = {
  transactions: [
    { date: '2026-09-24', merchant: 'Harbour Tickets', amountCents: 2450, currencyCode: 'CAD' },
    { date: '2026-09-24', merchant: 'Dinner', amountCents: 12000, shareCents: 4000, currencyCode: 'CAD' },
    { date: '2026-09-20', merchant: 'Maple Corner Mall', amountCents: 890, currencyCode: 'CAD' },
  ],
  incomes: [
    { id: 'i1', startsOn: '2026-09-18', amountCents: 140000, coversDays: 14, label: 'Pay' },
  ],
  spreads: [
    { id: 's1', startsOn: '2026-09-01', amountCents: 120000, coversDays: 30, label: 'Rent' },
    { id: 's2', startsOn: '2026-09-24', amountCents: 100, coversDays: 30, label: 'Odd cents' },
  ],
};

test('the indexed day totals match dayTotals on every day of a month', () => {
  const index = buildLedgerIndex(LEDGER);
  for (let day = 1; day <= 30; day += 1) {
    const key = dayKeyOf(2026, 9, day);
    assert.deepEqual(indexedDayTotals(index, key), dayTotals(key, LEDGER), `day ${key}`);
  }
});

test('the indexed week and month totals match the full scans', () => {
  const index = buildLedgerIndex(LEDGER);
  assert.deepEqual(indexedWeekTotals(index, '2026-09-24'), weekTotals('2026-09-24', LEDGER));
  assert.deepEqual(indexedMonthTotals(index, 2026, 9), monthTotals(2026, 9, LEDGER));
});

test('a day carries only the rows with a share on that day, in ledger order', () => {
  const index = buildLedgerIndex(LEDGER);
  const entries = indexedDayEntries(index, '2026-09-24');
  assert.deepEqual(entries.transactions, LEDGER.transactions.filter((row) => row.date === '2026-09-24'));
  assert.deepEqual(entries.incomes, LEDGER.incomes.filter((income) => incomeShare(income, '2026-09-24') > 0));
  assert.deepEqual(entries.spreads, LEDGER.spreads.filter((spread) => expenseShare(spread, '2026-09-24') > 0));
});

test('search records are normalised, counted and newest first', () => {
  const index = buildLedgerIndex(LEDGER);
  assert.equal(index.search.length, 6);

  const first = index.search[0];
  assert.equal(first.firstDay, '2026-09-24');
  assert.equal(first.kind, 'spread');

  const tickets = index.search.find((match) => match.entry.merchant === 'Harbour Tickets');
  assert.equal(tickets.text, 'harbour tickets');
  assert.equal(tickets.countedCents, 2450);

  const shared = index.search.find((match) => match.entry.merchant === 'Dinner');
  assert.equal(shared.countedCents, 4000);
  assert.equal(shared.chargedCents, 12000);
});

test('search text loses case and accents but keeps the words', () => {
  assert.equal(normaliseSearchText('  Café Crème  '), '  cafe creme  ');
});

test('every indexed allocation still sums to its whole amount', () => {
  for (let amount = 1; amount <= 30; amount += 1) {
    for (let days = 1; days <= 14; days += 1) {
      const ledger = {
        spreads: [{
          id: 's',
          startsOn: '2026-09-01',
          amountCents: amount,
          coversDays: days,
          label: 'Tiny spread',
        }],
      };
      const index = buildLedgerIndex(ledger);
      let total = 0;
      for (let offset = 0; offset < days; offset += 1) {
        const key = addDays('2026-09-01', offset);
        const indexed = indexedDayTotals(index, key);
        const full = dayTotals(key, ledger);
        assert.deepEqual(indexed, full, `${amount} cents over ${days} days on ${key}`);
        total += indexed.expenseCents;
      }
      assert.equal(total, amount, `${amount} cents over ${days} days`);
    }
  }
});
