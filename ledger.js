/**
 * SumDay — the ledger: what one day came to, and what the month looks like.
 *
 * Pure data in, pure data out: no DOM, no storage, no clock. Callers pass the
 * days they mean. Dates are calendar days as "YYYY-MM-DD" in local time and
 * money is integer cents, so each function has a small Swift twin.
 *
 * Three kinds of entry:
 *   transaction — money out on one day:
 *                 { date, merchant, amountCents, currencyCode, dateSource, shareCents? }
 *                 amountCents is the whole charge; shareCents, when present, is your part of it.
 *                 A row typed in by hand carries MANUAL_DATE_SOURCE and no reader's words.
 *   income      — money in, spread across the days it covers:
 *                 { startsOn, amountCents, coversDays, label }
 *   spread      — money out, spread across the days it covers, for rent, insurance
 *                 or a big shop: an income's shape, counted the other way.
 *
 * A biweekly cheque of $1,400 covering fourteen days puts $100 on each of
 * those days, so a day answers "am I up or down today" instead of spiking on
 * payday and starving for the next thirteen days. Rent spread over thirty days
 * does the same on the way out.
 */

/**
 * The dateSource of a row typed in by hand: no reader saw it, so there are no
 * words a date was read from.
 */
export const MANUAL_DATE_SOURCE = 'added by hand';

/* ------------------------------------------------------------------------- *
 * Calendar days
 * ------------------------------------------------------------------------- */

/** The calendar day a Date falls on, as "2026-09-24", in local time. */
export function dayKey(date) {
  const value = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(value.getTime())) throw new TypeError('dayKey: not a valid Date');
  return `${pad(value.getFullYear(), 4)}-${pad(value.getMonth() + 1, 2)}-${pad(value.getDate(), 2)}`;
}

/** "2026-09-24" stepped by whole days; months and years roll over themselves. */
export function addDays(key, delta) {
  const { year, month, day } = partsOf(key);
  return dayKey(new Date(year, month - 1, day + delta));
}

/**
 * "2026-09-24" stepped by whole months. The day is kept, or the month's last
 * day when it is shorter, so 31 January plus a month is 28 February.
 */
export function addMonths(key, delta) {
  const { year, month, day } = partsOf(key);
  const first = new Date(year, month - 1 + delta, 1);
  const last = daysInMonth(first.getFullYear(), first.getMonth() + 1);
  return dayKeyOf(first.getFullYear(), first.getMonth() + 1, Math.min(day, last));
}

/** Whole days from one key to another: positive when `to` is later. */
export function dayDifference(fromKey, toKey) {
  return Math.round((utc(toKey) - utc(fromKey)) / 86400000);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayOf(key) {
  return new Date(utc(key)).getUTCDay();
}

/** 28, 29, 30 or 31. `month` is 1-12. */
export function daysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

/** The key for one day of a month. `month` is 1-12. */
export function dayKeyOf(year, month, day) {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/* ------------------------------------------------------------------------- *
 * Money per day
 * ------------------------------------------------------------------------- */

/**
 * How much of an income belongs to one day, in cents: zero outside the days it
 * covers. See shareAcrossDays for the arithmetic.
 */
export function incomeShare(income, key) {
  return shareAcrossDays(income, key);
}

/**
 * How much of a spread expense — rent, insurance, a big shop — belongs to one
 * day, in cents. The same arithmetic as an income, counted as money out.
 */
export function expenseShare(spread, key) {
  return shareAcrossDays(spread, key);
}

/**
 * The share is the amount divided by the days it covers, with the leftover
 * cents given to the first days, so the shares always add up to the amount
 * exactly.
 *
 * The days it covers run forward from the day the money moves, so the days
 * ahead carry the rate. What that costs: a cheque that is late leaves the days
 * between the two uncovered, and they read as a day that is only spending.
 * Backward spreading was weighed and passed over, because it would credit
 * nothing until the next cheque lands and would rewrite those days when it did.
 */
function shareAcrossDays(entry, key) {
  const amount = Math.round(entry.amountCents);
  const days = Math.max(1, Math.round(entry.coversDays || 1));
  const offset = dayDifference(entry.startsOn, key);
  if (offset < 0 || offset >= days) return 0;

  const base = Math.trunc(amount / days);
  const leftover = amount - base * days;
  return base + (offset < leftover ? 1 : 0);
}

/**
 * How many days one period of a repeating expense covers, counted from the day
 * it starts: seven for a week, fourteen for a fortnight, and the real length of
 * the month for a month, so a monthly rent never drifts a day at a time.
 * Throws a TypeError for any other period.
 */
export function periodDays(startsOn, period) {
  if (period === 'week') return 7;
  if (period === 'fortnight') return 14;
  if (period === 'month') return dayDifference(startsOn, addMonths(startsOn, 1));
  throw new TypeError(`periodDays: "${period}" is not week, fortnight or month`);
}

/**
 * One day, whole.
 *
 * @param {string} key  "2026-09-24"
 * @param {{transactions?: object[], incomes?: object[], spreads?: object[]}} entries
 * @returns {{key: string, incomeCents: number, expenseCents: number, netCents: number}}
 */
export function dayTotals(key, entries = {}) {
  const transactions = entries.transactions || [];
  const incomes = entries.incomes || [];
  const spreads = entries.spreads || [];

  let expenseCents = 0;
  for (const transaction of transactions) {
    if (transaction.date === key) expenseCents += shareOf(transaction);
  }
  for (const spread of spreads) {
    expenseCents += expenseShare(spread, key);
  }

  let incomeCents = 0;
  for (const income of incomes) {
    incomeCents += incomeShare(income, key);
  }

  return { key, incomeCents, expenseCents, netCents: incomeCents - expenseCents };
}

/**
 * What a list of search matches adds up to, in whole cents.
 *
 * A match is `{ kind, entry }`, where kind is 'transaction', 'spread' or
 * 'income'. A transaction counts only your part of the charge; a spread or an
 * income counts its full amount, with no apportioning across the days it covers.
 * `shared` is true when at least one counted transaction has a part smaller
 * than its charge, so the screen can say why the total differs from the bills.
 *
 * @param {{ kind: string, entry: object }[]} matches
 * @returns {{ count: number, incomeCents: number, expenseCents: number, netCents: number, shared: boolean }}
 */
export function searchTotals(matches = []) {
  let incomeCents = 0;
  let expenseCents = 0;
  let shared = false;

  for (const match of matches) {
    if (!match || !match.entry) continue;
    const entry = match.entry;

    if (match.kind === 'income') {
      incomeCents += Math.round(entry.amountCents);
    } else if (match.kind === 'spread') {
      expenseCents += Math.round(entry.amountCents);
    } else if (match.kind === 'transaction') {
      const charged = Math.round(entry.amountCents);
      const mine = shareOf(entry);
      expenseCents += mine;
      if (mine !== charged) shared = true;
    }
  }

  return {
    count: matches.length,
    incomeCents,
    expenseCents,
    netCents: incomeCents - expenseCents,
    shared,
  };
}

/** Every day of a month, in order. `month` is 1-12. */
export function monthTotals(year, month, entries = {}) {
  const count = daysInMonth(year, month);
  const days = [];
  for (let day = 1; day <= count; day += 1) {
    days.push(dayTotals(dayKeyOf(year, month, day), entries));
  }
  return days;
}

/** The seven days of the week that holds `key`, Sunday first. */
export function weekTotals(key, entries = {}) {
  const sunday = addDays(key, -weekdayOf(key));
  const days = [];
  for (let offset = 0; offset < 7; offset += 1) {
    days.push(dayTotals(addDays(sunday, offset), entries));
  }
  return days;
}

/** True when nothing at all is recorded: no purchase, cheque or spread. */
export function isLedgerEmpty(entries = {}) {
  return (entries.transactions || []).length === 0
    && (entries.incomes || []).length === 0
    && (entries.spreads || []).length === 0;
}

/* ------------------------------------------------------------------------- *
 * Transactions
 * ------------------------------------------------------------------------- */

/**
 * Add parsed rows to the ledger without ever recording the same row twice.
 *
 * A transaction's fingerprint is its day, merchant and amount, plus which
 * repeat of that triple it is within one import. Importing the same screenshot
 * again therefore adds nothing, while two genuinely separate purchases in one
 * import stay two rows.
 *
 * @param {object[]} existing  Transactions already in the ledger.
 * @param {object[]} rows      Rows from parseTransactions().
 * @returns {{transactions: object[], added: object[], skipped: number}}
 */
export function mergeTransactions(existing, rows) {
  const seen = new Set(existing.map((transaction) => transaction.fingerprint));
  const repeats = new Map();
  const added = [];

  for (const row of rows) {
    const base = rowKey(row);
    const repeat = repeats.get(base) || 0;
    repeats.set(base, repeat + 1);

    const fingerprint = fingerprintOf(row, repeat);
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    added.push({ ...row, fingerprint });
  }

  return {
    transactions: existing.concat(added),
    added,
    skipped: rows.length - added.length,
  };
}

/* ------------------------------------------------------------------------- *
 * Small helpers
 * ------------------------------------------------------------------------- */

/**
 * What a transaction costs you: your part when it has one, otherwise the whole
 * charge. A share never changes the charge itself, and never exceeds it.
 */
export function shareOf(transaction) {
  const charged = Math.round(transaction.amountCents);
  const share = transaction.shareCents;
  if (!Number.isFinite(share)) return charged;
  return Math.min(Math.max(Math.round(share), 0), charged);
}

/**
 * The same transaction with your part set. `null` or `undefined` clears it, and
 * so does a part equal to the whole charge, so a transaction only carries a
 * share when it is actually shared. A part of zero is allowed: it means you
 * paid for someone else entirely. Throws a TypeError unless the part is whole
 * cents from zero up to the charge.
 */
export function withShare(transaction, shareCents) {
  const charged = Math.round(transaction.amountCents);
  const next = { ...transaction };
  delete next.shareCents;
  if (shareCents == null) return next;
  if (!Number.isInteger(shareCents) || shareCents < 0 || shareCents > charged) {
    throw new TypeError(`withShare: a share must be whole cents from 0 to ${charged}`);
  }
  if (shareCents !== charged) next.shareCents = shareCents;
  return next;
}

/**
 * The same transaction with a new charge, and your part of it. The part follows
 * withShare: null or undefined means the whole charge, and a part equal to the
 * charge is the same as none. Throws a TypeError unless the charge is whole
 * cents above zero and the part fits inside it.
 */
export function withAmounts(transaction, amountCents, shareCents) {
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new TypeError('withAmounts: a charge must be whole cents above zero');
  }
  return withShare({ ...transaction, amountCents }, shareCents == null ? null : shareCents);
}

/** The day, merchant and amount of a row, without the repeat count. */
function rowKey(row) {
  return `${row.date}|${row.merchant}|${row.amountCents}`;
}

/**
 * The identity of a row: its day, merchant and amount, plus which repeat of
 * that triple it is within one import. Two rows with the same fingerprint are
 * the same purchase, so importing or restoring the same thing twice adds
 * nothing the second time.
 */
export function fingerprintOf(row, repeat = 0) {
  return `${rowKey(row)}|${repeat}`;
}

/**
 * The fingerprint a row takes when it is added to a ledger: the next free
 * repeat of its day, merchant and amount, so adding a second identical expense
 * by hand keeps both. A row whose amounts were edited keeps its old
 * fingerprint, which is therefore never handed out a second time.
 */
export function fingerprintFor(existing = [], row) {
  const base = rowKey(row);
  const taken = new Set(existing.map((transaction) => transaction.fingerprint));
  let repeat = 0;
  while (taken.has(`${base}|${repeat}`)) repeat += 1;
  return `${base}|${repeat}`;
}

function partsOf(key) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key));
  if (!match) throw new TypeError(`ledger: "${key}" is not a "YYYY-MM-DD" day`);
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

function utc(key) {
  const { year, month, day } = partsOf(key);
  return Date.UTC(year, month - 1, day);
}

function pad(value, width) {
  return String(value).padStart(width, '0');
}
