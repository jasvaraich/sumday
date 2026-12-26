/**
 * Where the ledger lives on this device: one JSON document in localStorage.
 *
 * This file is the only place the app keeps money on the device, so the day
 * the numbers move to a database it is this file that changes and the pages
 * do not: loadLedger and saveLedger become calls to that database, and the
 * document keeps the same shape. The document carries its own account id
 * (see account.js) so every row can go there saying whose it is.
 *
 * Nothing is sent anywhere, and there is no account to sign in to. Loading
 * is forgiving — a missing or unreadable document comes back empty rather
 * than throwing — but saving reports honestly, so the page can tell you when
 * this browser has refused to keep the numbers.
 */

import { MANUAL_DATE_SOURCE, fingerprintFor, mergeTransactions, withAmounts } from './ledger.js';
import { newId, accountIdOf } from './account.js';
import { cleanNames } from './names.js';

const KEY = 'sumday.v1';
const VAULT_KEY = 'sumday.vault.v1';
const FIELD_KEY = 'sumday.field.v1';
const AI_KEY = 'sumday.ai.v1';
const VERSION = 1;

/** What a colour from a picture has to look like to be kept. */
const HEX = /^#[0-9a-f]{6}$/i;

export function emptyLedger() {
  return { version: VERSION, accountId: newId(), transactions: [], incomes: [], spreads: [], names: [] };
}

export function loadLedger(onInit) {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) {
      const ledger = emptyLedger();
      onInit?.(ledger);
      return ledger;
    }
    const stored = JSON.parse(raw);
    if (!stored || typeof stored !== 'object') throw new TypeError('Invalid ledger');
    const accountId = accountIdOf(stored);
    const ledger = {
      version: VERSION,
      accountId: accountId || newId(),
      transactions: Array.isArray(stored.transactions) ? stored.transactions : [],
      incomes: Array.isArray(stored.incomes) ? stored.incomes : [],
      spreads: Array.isArray(stored.spreads) ? stored.spreads : [],
      names: cleanNames(stored.names),
    };
    if (!accountId) onInit?.(ledger);
    return ledger;
  } catch (error) {
    // Never replace unreadable saved data with an empty ledger on startup.
    onInit?.(null);
    return emptyLedger();
  }
}

/** @returns {boolean} true when the document was written. */
export function saveLedger(ledger) {
  try {
    localStorage.setItem(KEY, JSON.stringify({
      version: VERSION,
      accountId: accountIdOf(ledger) || newId(),
      transactions: ledger.transactions,
      incomes: ledger.incomes,
      spreads: ledger.spreads || [],
      names: cleanNames(ledger.names),
    }));
    return true;
  } catch (error) {
    return false;
  }
}

/** Add rows from the importer, skipping ones already recorded. */
export function addTransactions(ledger, rows) {
  const merged = mergeTransactions(ledger.transactions, rows || []);
  return {
    ledger: { ...ledger, transactions: merged.transactions },
    added: merged.added,
    skipped: merged.skipped,
  };
}

/**
 * Add an income: money that arrives on `startsOn` and covers `coversDays` days.
 * @param {{amountCents: number, startsOn: string, coversDays?: number, label?: string}} input
 */
export function addIncome(ledger, input) {
  const income = {
    id: newId('i'),
    startsOn: input.startsOn,
    amountCents: Math.round(input.amountCents),
    coversDays: Math.max(1, Math.round(input.coversDays || 1)),
    label: String(input.label || '').trim(),
  };
  return { income, ledger: { ...ledger, incomes: ledger.incomes.concat(income) } };
}

export function removeIncome(ledger, id) {
  return { ...ledger, incomes: ledger.incomes.filter((income) => income.id !== id) };
}

/**
 * An expense that covers a run of days — rent, insurance, a big shop — entered
 * once and divided over the days it covers, the way an income is. It is money
 * out, so it lowers each of those days instead of raising it.
 *
 * @param {{amountCents: number, startsOn: string, coversDays?: number, label?: string}} input
 */
export function addSpread(ledger, input) {
  const spread = {
    id: newId('s'),
    startsOn: input.startsOn,
    amountCents: Math.round(input.amountCents),
    coversDays: Math.max(1, Math.round(input.coversDays || 1)),
    label: String(input.label || '').trim(),
  };
  return { spread, ledger: { ...ledger, spreads: (ledger.spreads || []).concat(spread) } };
}

export function removeSpread(ledger, id) {
  return { ...ledger, spreads: (ledger.spreads || []).filter((spread) => spread.id !== id) };
}

/**
 * The same income with its amount, days or start changed. Its id stays, so the
 * days it covers move with the edit rather than a second cheque appearing.
 * @param {{amountCents: number, startsOn: string, coversDays?: number, label?: string}} input
 */
export function updateIncome(ledger, id, input) {
  return {
    ...ledger,
    incomes: ledger.incomes.map((income) => (income.id === id ? periodEntry(income, input) : income)),
  };
}

/** The same, for a spread expense: its slices move to the days it now covers. */
export function updateSpread(ledger, id, input) {
  return {
    ...ledger,
    spreads: (ledger.spreads || []).map((spread) => (spread.id === id ? periodEntry(spread, input) : spread)),
  };
}

/** An entry's fields, checked the way the forms check them. */
function periodEntry(entry, input) {
  const amountCents = Math.round(input.amountCents);
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new TypeError('update: an amount must be whole cents above zero');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.startsOn))) {
    throw new TypeError('update: the day must be "YYYY-MM-DD"');
  }

  return {
    ...entry,
    startsOn: String(input.startsOn),
    amountCents,
    coversDays: Math.max(1, Math.round(input.coversDays || 1)),
    label: String(input.label || '').trim(),
  };
}

export function removeTransaction(ledger, fingerprint) {
  return {
    ...ledger,
    transactions: ledger.transactions.filter((transaction) => transaction.fingerprint !== fingerprint),
  };
}

/**
 * Set what a transaction was charged and what it cost you, found by its
 * fingerprint. A part of null puts back the whole charge. The fingerprint is
 * left alone: it is the row's identity, so a screenshot re-imported after an
 * edit is still recognised.
 */
export function setAmounts(ledger, fingerprint, amountCents, shareCents) {
  return {
    ...ledger,
    transactions: ledger.transactions.map((transaction) => (
      transaction.fingerprint === fingerprint
        ? withAmounts(transaction, amountCents, shareCents)
        : transaction
    )),
  };
}

/**
 * An expense typed in by hand: money out that never reached the card, so no
 * reader saw it. It is kept in CAD, and says it was added by hand.
 *
 * @param {{date: string, merchant?: string, amountCents: number, currencyCode?: string}} input
 */
export function addManualTransaction(ledger, input) {
  const amountCents = Math.round(input.amountCents);
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new TypeError('addManualTransaction: an expense must be whole cents above zero');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.date))) {
    throw new TypeError('addManualTransaction: the day must be "YYYY-MM-DD"');
  }

  const row = {
    date: String(input.date),
    merchant: String(input.merchant || '').trim() || 'Expense',
    amountCents,
    currencyCode: input.currencyCode || 'CAD',
    dateSource: MANUAL_DATE_SOURCE,
  };
  const transaction = { ...row, fingerprint: fingerprintFor(ledger.transactions, row) };

  return {
    transaction,
    ledger: { ...ledger, transactions: ledger.transactions.concat(transaction) },
  };
}


/* ------------------------------------------------------------------------- *
 * The vault's settings, kept apart from the ledger
 * ------------------------------------------------------------------------- */

/**
 * The vault's settings live under their own key, never inside the ledger
 * document, so the token cannot end up in a backup file or in a sheet.
 *
 * @returns {{owner: string, repo: string, token: string, lastSavedAt: string}|null}
 */
export function loadVault() {
  try {
    const raw = localStorage.getItem(VAULT_KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw);
    if (!stored || typeof stored !== 'object') return null;
    const { owner, repo, token } = stored;
    if (typeof owner !== 'string' || typeof repo !== 'string' || typeof token !== 'string') return null;
    if (!owner || !repo || !token) return null;
    return {
      owner,
      repo,
      token,
      lastSavedAt: typeof stored.lastSavedAt === 'string' ? stored.lastSavedAt : '',
      lastError: typeof stored.lastError === 'string' ? stored.lastError : '',
    };
  } catch (error) {
    return null;
  }
}

/** @returns {boolean} true when the settings were written. */
export function saveVault(settings) {
  try {
    localStorage.setItem(VAULT_KEY, JSON.stringify({
      owner: settings.owner,
      repo: settings.repo,
      token: settings.token,
      lastSavedAt: settings.lastSavedAt || '',
      lastError: settings.lastError || '',
    }));
    return true;
  } catch (error) {
    return false;
  }
}

/** Forget the vault on this device. The copy on GitHub is untouched. */
export function forgetVault() {
  try {
    localStorage.removeItem(VAULT_KEY);
    return true;
  } catch (error) {
    return false;
  }
}


/* ------------------------------------------------------------------------- *
 * The field's colours, kept apart from the ledger as well
 * ------------------------------------------------------------------------- */

/**
 * The field is a look, not money: four colours sampled from a picture on this
 * phone, under their own key, so a backup file or a sheet never carries them and
 * a restore never repaints someone else's page.
 *
 * @returns {{base: string, a: string, b: string, c: string}|null}
 */
export function loadField() {
  try {
    const raw = localStorage.getItem(FIELD_KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw);
    if (!stored || typeof stored !== 'object') return null;

    const { base, a, b, c } = stored;
    const colours = [base, a, b, c];
    if (!colours.every((colour) => typeof colour === 'string' && HEX.test(colour))) return null;

    return { base, a, b, c };
  } catch (error) {
    return null;
  }
}

/** @returns {boolean} true when the colours were written. */
export function saveField(field) {
  try {
    localStorage.setItem(FIELD_KEY, JSON.stringify({
      base: field.base,
      a: field.a,
      b: field.b,
      c: field.c,
    }));
    return true;
  } catch (error) {
    return false;
  }
}

/** Back to the app's own cream field. The picture was never kept. */
export function forgetField() {
  try {
    localStorage.removeItem(FIELD_KEY);
    return true;
  } catch (error) {
    return false;
  }
}


/* ------------------------------------------------------------------------- *
 * The AI's key and model, kept apart from the ledger as well
 * ------------------------------------------------------------------------- */

/**
 * The AI settings — a free OpenRouter key and model id, and a free Google AI
 * Studio key and model id that stand in when OpenRouter cannot answer — live
 * under their own key, never inside the ledger document, so a backup file or
 * the vault never carries a key and a restore never writes over it.
 *
 * @returns {{key: string, model: string, geminiKey: string, geminiModel: string}|null}
 */
export function loadAi() {
  try {
    const raw = localStorage.getItem(AI_KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw);
    if (!stored || typeof stored !== 'object') return null;
    const key = typeof stored.key === 'string' ? stored.key : '';
    const geminiKey = typeof stored.geminiKey === 'string' ? stored.geminiKey : '';
    if (!key && !geminiKey) return null;
    return {
      key,
      model: typeof stored.model === 'string' ? stored.model : '',
      geminiKey,
      geminiModel: typeof stored.geminiModel === 'string' ? stored.geminiModel : '',
    };
  } catch (error) {
    return null;
  }
}

/** @returns {boolean} true when the settings were written. */
export function saveAi(settings) {
  try {
    localStorage.setItem(AI_KEY, JSON.stringify({
      key: settings.key,
      model: settings.model,
      geminiKey: settings.geminiKey || '',
      geminiModel: settings.geminiModel || '',
    }));
    return true;
  } catch (error) {
    return false;
  }
}
