/**
 * SumDay — your names: the preferred name for a shop you have corrected.
 *
 * The name book lives in the ledger document, so it stays on the phone and goes
 * into a backup file and the vault with the transactions. Nothing here touches
 * the DOM or storage.
 *
 * An entry is { key, name, from }: the key is the shop descriptor folded to
 * what a match tests — no case, accents, amounts, payment prefixes or store
 * numbers — the name is what you wanted it called, and from is the descriptor
 * that taught it.
 */

/** A descriptor folded to what a match tests: its plain words, with no numbers. */
export function nameKey(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    // "SQ *" and "PP*" are the payment processor's prefix, not the shop's name.
    .replace(/^\s*(?:sq|pp|sp|tst|paypal)\s*[*#-]\s*/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter((word) => word && !/^\d+$/.test(word))
    .join(' ');
}

/** The name you chose for a descriptor, or '' when it has none yet. */
export function nameFromBook(book = [], rawName) {
  const key = nameKey(rawName);
  if (!key) return '';
  const found = (Array.isArray(book) ? book : [])
    .find((entry) => entry && entry.key === key);
  return found && typeof found.name === 'string' ? found.name : '';
}

/**
 * The book with `rawName` remembered as `name`. A preference already in the
 * book for that key is replaced, because this is the latest choice; the same
 * name comes back as the same book.
 */
export function rememberName(book = [], rawName, name) {
  const key = nameKey(rawName);
  const preferred = cleanName(name);
  const from = cleanText(rawName);
  if (!key || !from || !preferred) return book;

  const entries = Array.isArray(book) ? book : [];
  const at = entries.findIndex((entry) => entry && entry.key === key);
  if (at >= 0 && entries[at].name === preferred && entries[at].from === from) return book;

  const next = { key, name: preferred, from };
  if (at < 0) return entries.concat(next);
  return entries.map((entry, index) => (index === at ? next : entry));
}

/** The book without a preference for `rawName`; an unknown name is the same book. */
export function forgetName(book = [], rawName) {
  const key = nameKey(rawName);
  if (!key) return book;
  const entries = Array.isArray(book) ? book : [];
  if (!entries.some((entry) => entry && entry.key === key)) return book;
  return entries.filter((entry) => !entry || entry.key !== key);
}

/** A name book from what was stored or restored: only entries that make sense. */
export function cleanNames(list) {
  const kept = [];
  const seen = new Set();
  for (const item of Array.isArray(list) ? list : []) {
    if (!item || typeof item !== 'object') continue;
    const key = nameKey(item.key || item.from || '');
    const preferred = cleanName(item.name || '');
    if (!key || !preferred || seen.has(key)) continue;
    seen.add(key);
    kept.push({
      key,
      name: preferred,
      from: cleanText(item.from) || key,
    });
  }
  return kept;
}

/** Merge a backup's names into this phone's: one already here is kept. */
export function mergeNames(current = [], incoming = []) {
  const names = cleanNames(current);
  const seen = new Set(names.map((entry) => entry.key));
  const added = [];
  for (const entry of cleanNames(incoming)) {
    if (seen.has(entry.key)) continue;
    seen.add(entry.key);
    names.push(entry);
    added.push(entry);
  }
  return { names, added };
}

/** A preferred name as it is kept: one line, no padding, and not too long. */
function cleanName(value) {
  const name = cleanText(value);
  if (!name || !/[A-Za-z0-9]/.test(name)) return '';
  return name.length > 60 ? name.slice(0, 60).trim() : name;
}

/** A descriptor as it is kept for the list: one line, no padding. */
function cleanText(value) {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  return text.length > 80 ? text.slice(0, 80).trim() : text;
}
