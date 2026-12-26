/** Derived data for one immutable ledger. Nothing here is persisted. */
import { addDays, weekdayOf, dayKeyOf, daysInMonth, incomeShare, expenseShare, shareOf } from './ledger.js';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function normaliseSearchText(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
}

function blankDay(key) {
  return { key, transactions: [], incomes: [], spreads: [], incomeCents: 0, expenseCents: 0 };
}

/** ISO keys already sort in calendar order. Stable ties keep the ledger's row order. */
function newestFirst(a, b) {
  if (a.firstDay !== b.firstDay) return a.firstDay > b.firstDay ? -1 : 1;
  if (a.lastDay === b.lastDay) return 0;
  return a.lastDay > b.lastDay ? -1 : 1;
}

export function buildLedgerIndex(ledger = {}) {
  const days = new Map();
  const periods = [];
  const months = new Map();
  const transactions = ledger.transactions || [];
  let currencyCode;
  let search;

  for (const row of transactions) {
    if (!row || !DAY_RE.test(row.date)) continue;
    if (!currencyCode && row.currencyCode) currencyCode = row.currencyCode;
    let day = days.get(row.date);
    if (!day) days.set(row.date, day = blankDay(row.date));
    day.transactions.push(row);
    day.expenseCents += shareOf(row);
  }

  // Index ranges, not individual days. A long allocation costs one record even
  // if the user only looks at today. Spreads precede incomes on tied searches.
  for (const kind of ['spread', 'income']) {
    for (const entry of ledger[`${kind}s`] || []) {
      if (!entry || !DAY_RE.test(entry.startsOn)) continue;
      const firstDay = entry.startsOn;
      const count = Math.max(1, Math.round(Number(entry.coversDays) || 1));
      const end = count === 1 ? firstDay : addDays(firstDay, Math.min(count - 1, 3652058));
      const lastDay = end.length === 10 ? end : '9999-12-31';
      periods.push({ kind, entry, firstDay, lastDay });
    }
  }

  function dayFor(key) {
    let day = days.get(key);
    if (!periods.length || day?.allocated) return day;
    const month = key.slice(0, 7);
    let candidates = months.get(month);
    if (!candidates) {
      candidates = periods.filter(({ firstDay, lastDay }) => firstDay.slice(0, 7) <= month && lastDay.slice(0, 7) >= month);
      months.set(month, candidates);
    }
    if (!candidates.length) return day;
    if (!day) days.set(key, day = blankDay(key));
    for (const { kind, entry, firstDay, lastDay } of candidates) {
      if (key < firstDay || key > lastDay) continue;
      const income = kind === 'income';
      const cents = income ? incomeShare(entry, key) : expenseShare(entry, key);
      if (cents > 0) (income ? day.incomes : day.spreads).push(entry);
      if (income) day.incomeCents += cents;
      else day.expenseCents += cents;
    }
    day.allocated = true;
    return day;
  }

  return {
    days, dayFor, currencyCode,
    // Navigation and spreadsheet exports don't pay for sorting or folding names.
    get search() {
      if (search) return search;
      search = [];
      for (const entry of transactions) {
        if (!entry || typeof entry !== 'object') continue;
        const date = String(entry.date || '');
        search.push({ kind: 'transaction', entry, firstDay: date, lastDay: date,
          text: normaliseSearchText(entry.merchant), countedCents: shareOf(entry),
          chargedCents: Math.round(entry.amountCents) });
      }
      for (const period of periods) {
        const cents = Math.round(period.entry.amountCents);
        search.push({ ...period, text: normaliseSearchText(period.entry.label), countedCents: cents, chargedCents: cents });
      }
      return search.sort(newestFirst);
    },
  };
}

export function indexedDayTotals(index, key) {
  const { incomeCents = 0, expenseCents = 0 } = index.dayFor(key) || {};
  return { key, incomeCents, expenseCents, netCents: incomeCents - expenseCents };
}

export function indexedDayEntries(index, key) {
  const { transactions, incomes, spreads } = index.dayFor(key) || blankDay(key);
  return { transactions, incomes, spreads };
}

export function indexedMonthTotals(index, year, month) {
  const count = daysInMonth(year, month);
  return Array.from({ length: count }, (_, i) => indexedDayTotals(index, dayKeyOf(year, month, i + 1)));
}

export function indexedWeekTotals(index, key) {
  const sunday = addDays(key, -weekdayOf(key));
  return Array.from({ length: 7 }, (_, i) => indexedDayTotals(index, addDays(sunday, i)));
}
