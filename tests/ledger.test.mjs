/**
 * Node test for the ledger — no browser needed:
 *
 *     node --test tests/
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  dayKey,
  addDays,
  addMonths,
  periodDays,
  groupSpreadsByPeriod,
  dayDifference,
  weekdayOf,
  daysInMonth,
  dayKeyOf,
  incomeShare,
  expenseShare,
  dayTotals,
  searchTotals,
  monthTotals,
  weekTotals,
  isLedgerEmpty,
  mergeTransactions,
  recordedMatches,
  shareOf,
  withShare,
  withAmounts,
  fingerprintFor,
} from '../ledger.js';

const BIWEEKLY = { startsOn: '2026-09-18', amountCents: 140000, coversDays: 14, label: 'Pay' };

test('a biweekly cheque spreads evenly over its fourteen days', () => {
  assert.equal(incomeShare(BIWEEKLY, '2026-09-18'), 10000);
  assert.equal(incomeShare(BIWEEKLY, '2026-09-25'), 10000);
  assert.equal(incomeShare(BIWEEKLY, '2026-10-01'), 10000, 'the last day it covers');
  assert.equal(incomeShare(BIWEEKLY, '2026-09-17'), 0, 'the day before it starts');
  assert.equal(incomeShare(BIWEEKLY, '2026-10-02'), 0, 'the day after it ends');
});

test('the fourteen shares add up to the whole cheque', () => {
  let total = 0;
  for (let offset = 0; offset < 14; offset += 1) {
    total += incomeShare(BIWEEKLY, addDays('2026-09-18', offset));
  }
  assert.equal(total, 140000);
});

test('an amount that does not divide evenly still adds up', () => {
  const odd = { startsOn: '2026-09-01', amountCents: 10000, coversDays: 3, label: '' };
  assert.equal(incomeShare(odd, '2026-09-01'), 3334);
  assert.equal(incomeShare(odd, '2026-09-02'), 3333);
  assert.equal(incomeShare(odd, '2026-09-03'), 3333);
});

test('a day is what came in minus what went out', () => {
  const entries = {
    transactions: [{ date: '2026-09-24', merchant: 'Harbour Tickets', amountCents: 2000 }],
    incomes: [BIWEEKLY],
  };
  assert.deepEqual(dayTotals('2026-09-24', entries), {
    key: '2026-09-24',
    incomeCents: 10000,
    expenseCents: 2000,
    netCents: 8000,
  });
});

test('a month holds every day, in order', () => {
  const days = monthTotals(2026, 9, {});
  assert.equal(days.length, 30);
  assert.equal(days[0].key, '2026-09-01');
  assert.equal(days[29].key, '2026-09-30');
  assert.equal(daysInMonth(2024, 2), 29, 'a leap February');
  assert.equal(dayKeyOf(2026, 9, 1), '2026-09-01');
});

test('a week runs Sunday to Saturday around the day asked for', () => {
  const week = weekTotals('2026-09-24', {}); // a Thursday
  assert.equal(week.length, 7);
  assert.equal(week[0].key, '2026-09-20', 'the Sunday before it');
  assert.equal(week[6].key, '2026-09-26', 'the Saturday after it');

  const sunday = weekTotals('2026-09-20', {});
  assert.equal(sunday[0].key, '2026-09-20', 'a Sunday starts its own week');
  assert.equal(sunday[6].key, '2026-09-26');
});

test('the week carries what each of its days carries', () => {
  const entries = {
    spreads: [{ startsOn: '2026-09-01', amountCents: 120000, coversDays: 30, label: 'Rent' }],
  };
  const week = weekTotals('2026-09-24', entries);
  const total = week.reduce((sum, day) => sum + day.expenseCents, 0);
  assert.equal(total, 28000, 'seven days of a monthly rent');
});

test('day arithmetic crosses months, years and weekdays', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(dayDifference('2026-12-31', '2027-01-01'), 1);
  assert.equal(dayDifference('2026-09-24', '2026-09-18'), -6);
  assert.equal(weekdayOf('2026-09-24'), 4, 'Thursday');
  assert.equal(dayKey(new Date(2026, 8, 24, 12, 0, 0)), '2026-09-24');
});

test('a spread expense puts its slice on each day it covers, as money out', () => {
  const rent = { startsOn: '2026-09-01', amountCents: 120000, coversDays: 30, label: 'Rent' };
  assert.equal(expenseShare(rent, '2026-09-01'), 4000);
  assert.equal(expenseShare(rent, '2026-09-30'), 4000, 'the last day it covers');
  assert.equal(expenseShare(rent, '2026-10-01'), 0, 'the day after it ends');

  const totals = dayTotals('2026-09-15', { spreads: [rent] });
  assert.equal(totals.expenseCents, 4000);
  assert.equal(totals.incomeCents, 0);
  assert.equal(totals.netCents, -4000);
});

test('a spread that does not divide evenly gives the leftover cents to the first days', () => {
  const insurance = { startsOn: '2026-09-01', amountCents: 10000, coversDays: 3, label: 'Insurance' };
  assert.equal(expenseShare(insurance, '2026-09-01'), 3334);
  assert.equal(expenseShare(insurance, '2026-09-02'), 3333);
  assert.equal(expenseShare(insurance, '2026-09-03'), 3333);
});

test('a cheque, a purchase and a spread all count in the same day', () => {
  const entries = {
    transactions: [{ date: '2026-09-24', merchant: 'Coffee', amountCents: 450 }],
    incomes: [BIWEEKLY],
    spreads: [{ startsOn: '2026-09-01', amountCents: 120000, coversDays: 30, label: 'Rent' }],
  };
  assert.deepEqual(dayTotals('2026-09-24', entries), {
    key: '2026-09-24',
    incomeCents: 10000,
    expenseCents: 4450,
    netCents: 5550,
  });
});

test('a period covers a week, a fortnight, or the real length of the month', () => {
  assert.equal(periodDays('2026-09-01', 'week'), 7);
  assert.equal(periodDays('2026-09-01', 'fortnight'), 14);
  assert.equal(periodDays('2026-09-01', 'month'), 30);
  assert.equal(periodDays('2026-01-15', 'month'), 31, 'January into February');
  assert.equal(periodDays('2026-02-01', 'month'), 28, 'February');
  assert.equal(periodDays('2026-01-31', 'month'), 28, 'the day clamps to the shorter month');
  assert.throws(() => periodDays('2026-09-01', 'year'), TypeError);
});

test('spread groups follow the form order, keep row order and skip empty groups', () => {
  const weekly = { startsOn: '2026-01-31', coversDays: 7 };
  const biweekly = { startsOn: '2026-02-01', coversDays: 14 };
  const monthEnd = { startsOn: '2026-01-31', coversDays: 28 };
  const leapMonth = { startsOn: '2024-02-01', coversDays: 29 };
  const custom = { startsOn: '2026-01-01', coversDays: 28 };
  const entries = Object.freeze([custom, monthEnd, biweekly, leapMonth, weekly]);
  assert.deepEqual(groupSpreadsByPeriod(entries), [
    ['week', [weekly]], ['fortnight', [biweekly]], ['month', [monthEnd, leapMonth]], ['custom', [custom]],
  ]);
  assert.deepEqual(groupSpreadsByPeriod([biweekly]), [['fortnight', [biweekly]]]);
  assert.deepEqual(groupSpreadsByPeriod([]), []);
});

test("a month step keeps the day, or takes the month's last day", () => {
  assert.equal(addMonths('2026-09-24', 1), '2026-10-24');
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2026-12-15', 1), '2027-01-15');
});

test('importing the same rows twice adds nothing the second time', () => {
  const rows = [
    { merchant: 'Harbour Tickets', amountCents: 2450, currencyCode: 'CAD', date: '2026-09-24', dateSource: '3 hours ago' },
    { merchant: 'Riverside Parking', amountCents: 1375, currencyCode: 'CAD', date: '2026-09-24', dateSource: '4 hours ago' },
  ];

  const first = mergeTransactions([], rows);
  assert.equal(first.added.length, 2);

  const second = mergeTransactions(first.transactions, rows);
  assert.equal(second.added.length, 0);
  assert.equal(second.skipped, 2);
  assert.equal(second.transactions.length, 2);
});

test('two identical purchases in one import stay two rows', () => {
  const row = { merchant: 'Riverside Parking', amountCents: 1375, currencyCode: 'CAD', date: '2026-09-24', dateSource: '4 hours ago' };
  const result = mergeTransactions([], [row, { ...row }]);
  assert.equal(result.added.length, 2);
  assert.notEqual(result.added[0].fingerprint, result.added[1].fingerprint);
});

test('a row that looks already recorded is matched, whatever its spelling', () => {
  const recorded = [
    { date: '2026-09-24', merchant: 'Harbour Tickets', amountCents: 2450, currencyCode: 'CAD', dateSource: '3 hours ago' },
    { date: '2026-09-24', merchant: 'Café Olé', amountCents: 900, currencyCode: 'CAD', dateSource: 'Sep 24' },
  ];
  const plain = [
    { date: '2026-09-24', merchant: 'harbour tickets', amountCents: 2450, currencyCode: 'CAD', dateSource: 'Sep 24' },
    { date: '2026-09-24', merchant: 'CAFE  OLE', amountCents: 900, currencyCode: 'CAD', dateSource: 'Sep 24' },
  ];
  const prefixed = [
    { date: '2026-09-24', merchant: 'SQ *Harbour Tickets', amountCents: 2450, currencyCode: 'CAD', dateSource: 'Sep 24' },
  ];
  const matches = recordedMatches(plain, recorded);
  assert.equal(matches[0], recorded[0]);
  assert.equal(matches[1], recorded[1], 'case, accents and spacing do not make another shop');
  assert.equal(recordedMatches(prefixed, recorded)[0], recorded[0], 'the processor prefix is not the shop');
});

test('a day that moved with relative date words still matches; one read plainly does not', () => {
  const recorded = [{
    date: '2026-09-23', merchant: 'Riverside Parking', amountCents: 1375, currencyCode: 'CAD', dateSource: 'Sep 23',
  }];
  const relative = [{
    date: '2026-09-24', merchant: 'Riverside Parking', amountCents: 1375, currencyCode: 'CAD', dateSource: '4 hours ago',
  }];
  const plain = [{
    date: '2026-09-24', merchant: 'Riverside Parking', amountCents: 1375, currencyCode: 'CAD', dateSource: 'Sep 24',
  }];
  const far = [{
    date: '2026-09-26', merchant: 'Riverside Parking', amountCents: 1375, currencyCode: 'CAD', dateSource: '4 hours ago',
  }];
  assert.equal(recordedMatches(relative, recorded)[0], recorded[0]);
  assert.equal(recordedMatches(plain, recorded)[0], null);
  assert.equal(recordedMatches(far, recorded)[0], null, 'three days is too far');
});

test('a name a letter off or a cent apart still matches; another shop or currency does not', () => {
  const recorded = [{
    date: '2026-10-02', merchant: 'Maple Corner Mall', amountCents: 890, currencyCode: 'CAD', dateSource: 'Friday',
  }];
  const typo = [{
    date: '2026-10-02', merchant: 'Maple Corner Mal', amountCents: 890, currencyCode: 'CAD', dateSource: 'Friday',
  }];
  const cent = [{
    date: '2026-10-02', merchant: 'Maple Corner Mall', amountCents: 891, currencyCode: 'CAD', dateSource: 'Friday',
  }];
  const elsewhere = [{
    date: '2026-10-02', merchant: 'Lotus Grocery Market', amountCents: 890, currencyCode: 'CAD', dateSource: 'Friday',
  }];
  const euros = [{
    date: '2026-10-02', merchant: 'Maple Corner Mall', amountCents: 890, currencyCode: 'EUR', dateSource: 'Friday',
  }];
  assert.equal(recordedMatches(typo, recorded)[0], recorded[0]);
  assert.equal(recordedMatches(cent, recorded)[0], recorded[0]);
  assert.equal(recordedMatches(elsewhere, recorded)[0], null);
  assert.equal(recordedMatches(euros, recorded)[0], null);
});

test('one recorded entry answers for one row, the closest first', () => {
  const recorded = [{
    date: '2026-09-24', merchant: 'Coffee', amountCents: 450, currencyCode: 'CAD', dateSource: '3 hours ago',
  }];
  const rows = [
    { date: '2026-09-25', merchant: 'Coffee', amountCents: 450, currencyCode: 'CAD', dateSource: '3 hours ago' },
    { date: '2026-09-24', merchant: 'Coffee', amountCents: 450, currencyCode: 'CAD', dateSource: '3 hours ago' },
    { date: '2026-09-24', merchant: 'Tea', amountCents: 300, currencyCode: 'CAD', dateSource: '3 hours ago' },
  ];
  const matches = recordedMatches(rows, recorded);
  assert.equal(matches[0], null, 'the recorded coffee is taken by the exact day first');
  assert.equal(matches[1], recorded[0]);
  assert.equal(matches[2], null);
});

test('a row the ledger already skipped by its fingerprint is matched even after an amount edit', () => {
  const recorded = [{
    date: '2026-09-24',
    merchant: 'Harbour Tickets',
    amountCents: 1800,
    currencyCode: 'CAD',
    dateSource: '3 hours ago',
    fingerprint: '2026-09-24|Harbour Tickets|2450|0',
  }];
  const rows = [{
    date: '2026-09-24', merchant: 'Harbour Tickets', amountCents: 2450, currencyCode: 'CAD', dateSource: '3 hours ago',
  }];
  assert.equal(recordedMatches(rows, recorded)[0], recorded[0]);
});

test('a row that cannot be compared never matches and never throws', () => {
  const recorded = [{
    date: '2026-09-24', merchant: 'Coffee', amountCents: 450, currencyCode: 'CAD', dateSource: '3 hours ago',
  }];
  const rows = [
    { date: '', merchant: 'Coffee', amountCents: 450, currencyCode: 'CAD', dateSource: '' },
    { date: '2026-09-24', merchant: '', amountCents: 450, currencyCode: 'CAD', dateSource: '3 hours ago' },
    { date: '2026-09-24', merchant: 'Coffee', amountCents: 0, currencyCode: 'CAD', dateSource: '3 hours ago' },
    null,
  ];
  assert.deepEqual(recordedMatches(rows, recorded), [null, null, null, null]);
});


test('a share is the whole charge unless one is set, and never more than the charge', () => {
  const charge = { date: '2026-09-24', merchant: 'Dinner', amountCents: 12000 };
  assert.equal(shareOf(charge), 12000);
  assert.equal(shareOf({ ...charge, shareCents: 4000 }), 4000);
  assert.equal(shareOf({ ...charge, shareCents: 99999 }), 12000, 'a share cannot exceed the charge');
});

test('a share is whole cents from zero up to the charge', () => {
  const charge = { date: '2026-09-24', merchant: 'Dinner', amountCents: 12000 };
  assert.equal(withShare(charge, 0).shareCents, 0, 'paid for someone else entirely');
  assert.throws(() => withShare(charge, 12001), TypeError);
  assert.throws(() => withShare(charge, -1), TypeError);
  assert.throws(() => withShare(charge, 40.5), TypeError);
  assert.equal(withShare(charge, 12000).shareCents, undefined, 'the whole charge clears the share');
});

test('only your part of a shared charge counts towards the day', () => {
  const charge = { date: '2026-09-24', merchant: 'Dinner', amountCents: 12000 };
  const totals = dayTotals('2026-09-24', { transactions: [withShare(charge, 4000)] });
  assert.equal(totals.expenseCents, 4000);
  assert.equal(charge.amountCents, 12000, 'the charge itself is untouched');
});


test('an amount edit changes the charge and keeps your part inside it', () => {
  const charge = { date: '2026-09-24', merchant: 'Dinner', amountCents: 12000 };
  const edited = withAmounts(charge, 18000, 9000);
  assert.equal(edited.amountCents, 18000);
  assert.equal(shareOf(edited), 9000);
  assert.equal(withAmounts(charge, 18000, 18000).shareCents, undefined, 'the whole charge clears the share');
  assert.throws(() => withAmounts(charge, 18000, 18001), TypeError);
  assert.throws(() => withAmounts(charge, 0, 0), TypeError);
});

test('editing the amount leaves the row fingerprint alone', () => {
  const row = {
    date: '2026-09-24',
    merchant: 'Harbour Tickets',
    amountCents: 2450,
    fingerprint: '2026-09-24|Harbour Tickets|2450|0',
  };
  assert.equal(withAmounts(row, 1800, null).fingerprint, row.fingerprint);
});

test('a new row takes the next free repeat of its day, merchant and amount', () => {
  const existing = [{
    date: '2026-09-24',
    merchant: 'Coffee',
    amountCents: 450,
    fingerprint: '2026-09-24|Coffee|450|0',
  }];
  assert.equal(
    fingerprintFor(existing, { date: '2026-09-24', merchant: 'Coffee', amountCents: 450 }),
    '2026-09-24|Coffee|450|1',
  );
  assert.equal(
    fingerprintFor([], { date: '2026-09-24', merchant: 'Coffee', amountCents: 450 }),
    '2026-09-24|Coffee|450|0',
  );
});


test('a ledger is empty only when nothing at all is recorded', () => {
  assert.equal(isLedgerEmpty({}), true);
  assert.equal(isLedgerEmpty({ spreads: [{ startsOn: '2026-09-01', amountCents: 100, coversDays: 2 }] }), false);
  assert.equal(isLedgerEmpty({ incomes: [BIWEEKLY] }), false);
  assert.equal(isLedgerEmpty({ transactions: [{ date: '2026-09-24', amountCents: 100 }] }), false);
});


test('search totals count full incomes and spreads, and only your part of a shared charge', () => {
  const matches = [
    { kind: 'income', entry: BIWEEKLY },
    { kind: 'spread', entry: { startsOn: '2026-09-01', amountCents: 62000, coversDays: 30, label: 'Rent' } },
    { kind: 'transaction', entry: { date: '2026-09-24', merchant: 'Dinner', amountCents: 12000, shareCents: 4000 } },
  ];
  assert.deepEqual(searchTotals(matches), {
    count: 3,
    incomeCents: 140000,
    expenseCents: 66000,
    netCents: 74000,
    shared: true,
  });
});

test('search totals leave whole charges alone and flag only a smaller part', () => {
  const whole = { kind: 'transaction', entry: { date: '2026-09-24', merchant: 'Coffee', amountCents: 450 } };
  const split = { kind: 'transaction', entry: { date: '2026-09-24', merchant: 'Dinner', amountCents: 12000, shareCents: 4000 } };

  assert.equal(searchTotals([whole]).shared, false);
  assert.equal(searchTotals([whole]).expenseCents, 450);
  assert.equal(searchTotals([split]).shared, true);
  assert.equal(searchTotals([split]).expenseCents, 4000);
});

test('search totals are empty when nothing matched', () => {
  assert.deepEqual(searchTotals([]), {
    count: 0,
    incomeCents: 0,
    expenseCents: 0,
    netCents: 0,
    shared: false,
  });
});
