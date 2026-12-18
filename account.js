/**
 * SumDay — whose ledger this is, and the ids a row keeps for good.
 *
 * There is no account to sign in to: a ledger carries its own random id,
 * made the first time it is opened and kept with the numbers. A backup file
 * carries it too, so the day the data moves into a database every row still
 * says whose it is, and a phone with nothing on it that restores a backup
 * takes the id of the backup it restored rather than inventing a second one.
 *
 * Pure: no DOM, no storage, no network, so the same functions run under Node.
 */

/**
 * An id no other device will ever make: a random UUID where the browser has
 * crypto.randomUUID, and 128 random bits written into the same shape by hand
 * where it does not (an older Safari on a plain http page).
 *
 * @param {string} [prefix]  a short tag for the kind of row, e.g. "i".
 * @returns {string}
 */
export function newId(prefix = '') {
  const source = globalThis.crypto;
  let id = '';

  if (source && typeof source.randomUUID === 'function') {
    id = source.randomUUID();
  } else if (source && typeof source.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    source.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;

    let hex = '';
    for (let index = 0; index < bytes.length; index += 1) hex += bytes[index].toString(16).padStart(2, '0');
    id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  } else {
    id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  return prefix ? `${prefix}_${id}` : id;
}

/**
 * The account id a document carries, or "" when it has none. Anything that
 * is not a non-empty string is not an id: a document without one is still
 * readable, it just does not say whose it is yet.
 *
 * @returns {string}
 */
export function accountIdOf(entries) {
  const id = entries && typeof entries === 'object' ? entries.accountId : '';
  return typeof id === 'string' ? id.trim() : '';
}
