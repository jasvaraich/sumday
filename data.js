/**
 * The Data page: a copy of the ledger out of the phone, and back in.
 *
 * It runs on the same address as the app, so it reads and writes the same
 * document in this browser. A file is the backup, and the vault is a private
 * repository: both are mirrors of this phone, never a sync. The modules it
 * imports hold no DOM code; everything that draws something lives here.
 */

import { dayKey, isLedgerEmpty } from './ledger.js';
import { loadLedger, saveLedger, loadVault, saveVault, forgetVault } from './storage.js';
import { transactionsToTsv, dailyTotalsToTsv, backupToText, readBackup, mergeBackup, restoredMessage } from './backup.js';
import { vaultSettings, vaultRead, vaultWrite } from './vault.js';

const els = {
  copyTransactions: document.getElementById('copy-transactions'),
  copyDays: document.getElementById('copy-days'),
  saveBackup: document.getElementById('save-backup'),
  restoreFile: document.getElementById('restore-file'),
  backupStatus: document.getElementById('backup-status'),
  vaultSetup: document.getElementById('vault-setup'),
  vaultForm: document.getElementById('vault-form'),
  vaultToken: document.getElementById('vault-token'),
  vaultRepository: document.getElementById('vault-repository'),
  vaultConnected: document.getElementById('vault-connected'),
  vaultSaveNow: document.getElementById('vault-save-now'),
  vaultRestore: document.getElementById('vault-restore'),
  vaultForget: document.getElementById('vault-forget'),
  vaultNewToken: document.getElementById('vault-new-token'),
  vaultStatus: document.getElementById('vault-status'),
  storageNote: document.getElementById('storage-note'),
};

let ledger = loadLedger();
let vault = loadVault();
let vaultFormOpen = false;

function todayKey() {
  return dayKey(new Date());
}

/* ---------------------------------------------------------------------- *
 * Backup
 * ---------------------------------------------------------------------- */

function setBackupStatus(text, tone) {
  els.backupStatus.textContent = text;
  if (tone) els.backupStatus.dataset.tone = tone;
  else delete els.backupStatus.dataset.tone;
}

const canCopy = Boolean(navigator.clipboard && navigator.clipboard.writeText);
if (!canCopy) {
  els.copyTransactions.disabled = true;
  els.copyDays.disabled = true;
}

async function copyForSheet(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    setBackupStatus(done, 'done');
  } catch (error) {
    setBackupStatus('Could not copy to the clipboard.', 'error');
  }
}

els.copyTransactions.addEventListener('click', () => {
  const count = ledger.transactions.length;
  if (count === 0) {
    setBackupStatus('No transactions to copy yet.', '');
    return;
  }
  copyForSheet(
    transactionsToTsv(ledger.transactions),
    `Copied ${count} transaction${count === 1 ? '' : 's'} — paste into a sheet.`,
  );
});

els.copyDays.addEventListener('click', () => {
  if (isLedgerEmpty(ledger)) {
    setBackupStatus('Nothing to copy yet.', '');
    return;
  }
  copyForSheet(dailyTotalsToTsv(ledger), 'Copied the daily totals — paste into a sheet.');
});

els.saveBackup.addEventListener('click', () => {
  const blob = new Blob([backupToText(ledger, new Date())], { type: 'application/json' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = `sumday-backup-${todayKey()}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);

  setBackupStatus('Saved. Keep it somewhere other than this phone.', 'done');
});

els.restoreFile.addEventListener('change', async () => {
  const file = els.restoreFile.files && els.restoreFile.files[0];
  els.restoreFile.value = '';
  if (!file) return;

  try {
    const incoming = readBackup(await file.text());
    const result = mergeBackup(ledger, incoming);
    ledger = result.ledger;

    if (!saveLedger(ledger)) {
      setBackupStatus('This browser would not save the restore. Nothing is being kept on this device.', 'error');
      return;
    }

    setBackupStatus(restoredMessage(result), 'done');
  } catch (error) {
    setBackupStatus(messageOf(error), 'error');
  }
});

/* ---------------------------------------------------------------------- *
 * Vault
 * ---------------------------------------------------------------------- */

function setVaultStatus(text, tone) {
  els.vaultStatus.textContent = text;
  if (tone) els.vaultStatus.dataset.tone = tone;
  else delete els.vaultStatus.dataset.tone;
}

function renderVault() {
  const connected = Boolean(vault);
  els.vaultConnected.hidden = !connected || vaultFormOpen;
  els.vaultSetup.hidden = connected && !vaultFormOpen;
  els.vaultSetup.textContent = vaultFormOpen ? 'Cancel' : 'Set up the vault';
  els.vaultForm.hidden = !vaultFormOpen;
}

/** Put the ledger in the vault now, and say what happened. */
async function copyUp() {
  if (!vault) return;

  // An empty page must never overwrite a vault that holds a ledger.
  if (isLedgerEmpty(ledger) && vault.lastSavedAt) {
    setVaultStatus('This phone has no ledger, but the vault holds one. Tap Restore to bring it back.', 'error');
    return;
  }

  setVaultStatus('Saving to the vault…', '');
  try {
    const backup = JSON.parse(backupToText(ledger, new Date()));
    const result = await vaultWrite(vault, backup);
    vault = { ...vault, lastSavedAt: result.savedAt, lastError: '' };
    saveVault(vault);
    setVaultStatus(`Saved to the vault · ${whenSaved(result.savedAt)}`, 'done');
  } catch (error) {
    vault = { ...vault, lastError: messageOf(error) };
    saveVault(vault);
    setVaultStatus(`${messageOf(error)} Your numbers are still on this phone.`, 'error');
  }
}

els.vaultSetup.addEventListener('click', () => {
  vaultFormOpen = !vaultFormOpen;
  renderVault();
  if (vaultFormOpen) {
    if (vault) els.vaultRepository.value = `${vault.owner}/${vault.repo}`;
    els.vaultToken.focus();
  } else {
    setVaultStatus('', '');
  }
});

els.vaultNewToken.addEventListener('click', () => {
  vaultFormOpen = true;
  els.vaultRepository.value = vault ? `${vault.owner}/${vault.repo}` : '';
  els.vaultToken.value = '';
  renderVault();
  els.vaultToken.focus();
  setVaultStatus('Paste a new token. The copy in the repository is not touched.', '');
});

els.vaultForm.addEventListener('submit', async (event) => {
  event.preventDefault();

  let settings;
  try {
    settings = vaultSettings({ token: els.vaultToken.value, repository: els.vaultRepository.value });
  } catch (error) {
    setVaultStatus(messageOf(error), 'error');
    return;
  }

  setVaultStatus('Checking the vault…', '');
  try {
    const found = await vaultRead(settings);
    if (!saveVault(settings)) {
      setVaultStatus('This browser would not keep the token. Nothing is being kept on this device.', 'error');
      return;
    }

    // A new token for the same repository keeps what we know about the last
    // save, so an empty phone still cannot overwrite a vault that holds one.
    const samePlace = Boolean(vault) && vault.owner === settings.owner && vault.repo === settings.repo;
    vault = { ...settings, lastSavedAt: samePlace ? vault.lastSavedAt : '', lastError: '' };
    vaultFormOpen = false;
    els.vaultToken.value = '';
    renderVault();

    if (found.exists) {
      setVaultStatus(
        'Vault connected. It already holds a ledger — tap Restore to bring it here; otherwise this phone’s ledger replaces it on the next save.',
        'done',
      );
    } else {
      setVaultStatus('Vault connected. The app saves to it a couple of seconds after any change, and Save now saves at once.', 'done');
    }
  } catch (error) {
    setVaultStatus(messageOf(error), 'error');
  }
});

els.vaultSaveNow.addEventListener('click', () => { copyUp(); });

els.vaultRestore.addEventListener('click', async () => {
  if (!vault) return;
  setVaultStatus('Reading the vault…', '');
  try {
    const found = await vaultRead(vault);
    if (!found.exists || !found.text.trim()) {
      setVaultStatus('The vault has no ledger in it yet.', '');
      return;
    }

    const result = mergeBackup(ledger, readBackup(found.text));
    ledger = result.ledger;
    if (!saveLedger(ledger)) {
      setVaultStatus('This browser would not save the restore. Nothing is being kept on this device.', 'error');
      return;
    }
    setVaultStatus(restoredMessage(result), 'done');
  } catch (error) {
    setVaultStatus(messageOf(error), 'error');
  }
});

els.vaultForget.addEventListener('click', () => {
  forgetVault();
  vault = null;
  vaultFormOpen = false;
  renderVault();
  setVaultStatus('Forgotten on this phone. The copy on GitHub is untouched.', '');
});

/* ---------------------------------------------------------------------- *
 * Formatting
 * ---------------------------------------------------------------------- */

/** "just now", "12 minutes ago", or the day it happened. */
function whenSaved(iso) {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return 'just now';

  const seconds = Math.max(0, Math.round((Date.now() - then.getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  return then.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function messageOf(error) {
  return error && error.message ? error.message : String(error);
}

/* ---------------------------------------------------------------------- *
 * Start
 * ---------------------------------------------------------------------- */

renderVault();

if (vault) {
  // A save the app made on its own can fail with this page shut, so the reason
  // was kept for this page to show.
  if (vault.lastError) setVaultStatus(vault.lastError, 'error');
  else if (vault.lastSavedAt) setVaultStatus(`Last saved to the vault · ${whenSaved(vault.lastSavedAt)}`, '');
}

if (!saveLedger(ledger)) {
  els.storageNote.textContent = 'This browser will not keep data for this site, so nothing is remembered. Try a normal (not private) window.';
}
