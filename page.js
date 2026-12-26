/** Browser behaviour shared by the day and Data pages. */
import { loadLedger, saveLedger } from './storage.js';

export function openLedger(note) {
  // Only first launch and upgrades need a write. Don't serialise a whole
  // existing ledger just to test whether the browser supports storage.
  return loadLedger((ledger) => {
    if (!ledger || !saveLedger(ledger)) {
      note.textContent = ledger
        ? 'This browser will not keep data for this site. Try a normal (not private) window.'
        : 'Could not read the saved ledger. Check browser storage before adding entries.';
    }
  });
}

export function statusWriter(element) {
  return (text, tone = '') => {
    if (element.textContent !== text) element.textContent = text;
    if (tone) element.dataset.tone = tone;
    else if (element.hasAttribute('data-tone')) delete element.dataset.tone;
  };
}

export function messageOf(error) {
  return error?.message || String(error);
}

export function registerOffline() {
  if (!('serviceWorker' in navigator)) return;
  const worker = navigator.serviceWorker;
  if (worker.controller) {
    worker.addEventListener('controllerchange', () => window.location.reload(), { once: true });
  }
  worker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {});
}
