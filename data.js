/**
 * The Data page: a copy of the ledger out of the phone, and back in.
 *
 * It runs on the same address as the app, so it reads and writes the same
 * document in this browser. A file is the backup, and the vault is a private
 * repository: both are mirrors of this phone, never a sync. The modules it
 * imports hold no DOM code; everything that draws something lives here.
 */

import { dayKey, isLedgerEmpty } from './ledger.js';
import { loadLedger, saveLedger, loadVault, saveVault, forgetVault, loadField, saveField, forgetField, loadAi, saveAi } from './storage.js';
import { transactionsToTsv, dailyTotalsToTsv, backupToText, readBackup, mergeBackup, restoredMessage } from './backup.js';
import { vaultSettings, vaultRead, vaultWrite } from './vault.js';
import { sampleField } from './field.js';
import { aiSettings, aiCheck, DEFAULT_AI_MODEL, DEFAULT_GEMINI_MODEL } from './ai.js';
import { forgetName } from './names.js';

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
  fieldFile: document.getElementById('field-file'),
  fieldPick: document.getElementById('field-pick'),
  fieldClear: document.getElementById('field-clear'),
  fieldStatus: document.getElementById('field-status'),
  fieldSwatches: document.getElementById('field-swatches'),
  aiForm: document.getElementById('ai-form'),
  aiKey: document.getElementById('ai-key'),
  aiModel: document.getElementById('ai-model'),
  aiGeminiKey: document.getElementById('ai-gemini-key'),
  aiGeminiModel: document.getElementById('ai-gemini-model'),
  aiStatus: document.getElementById('ai-status'),
  nameList: document.getElementById('name-list'),
  namesStatus: document.getElementById('names-status'),
};

let ledger = loadLedger();
let vault = loadVault();
let fieldColours = loadField();
let ai = loadAi();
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

    renderNames();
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
    renderNames();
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
 * AI
 * ---------------------------------------------------------------------- */

function setAiStatus(text, tone) {
  els.aiStatus.textContent = text;
  if (tone) els.aiStatus.dataset.tone = tone;
  else delete els.aiStatus.dataset.tone;
}

// A saved key comes back into its field; with none saved the free model's id
// is filled in so only the key has to be pasted.
els.aiModel.value = ai && ai.model ? ai.model : DEFAULT_AI_MODEL;
els.aiGeminiModel.value = ai && ai.geminiModel ? ai.geminiModel : DEFAULT_GEMINI_MODEL;
if (ai) {
  els.aiKey.value = ai.key;
  els.aiGeminiKey.value = ai.geminiKey;
}

els.aiForm.addEventListener('submit', async (event) => {
  event.preventDefault();

  let settings;
  try {
    settings = aiSettings({
      key: els.aiKey.value,
      model: els.aiModel.value,
      geminiKey: els.aiGeminiKey.value,
      geminiModel: els.aiGeminiModel.value,
    });
  } catch (error) {
    setAiStatus(messageOf(error), 'error');
    return;
  }
  els.aiKey.value = settings.key;
  els.aiModel.value = settings.model;
  els.aiGeminiKey.value = settings.geminiKey;
  els.aiGeminiModel.value = settings.geminiModel;

  if (!saveAi(settings)) {
    setAiStatus('This browser would not keep the key. Nothing is being saved on this device.', 'error');
    return;
  }
  ai = settings;

  setAiStatus('Checking the model…', '');
  try {
    await aiCheck(settings);
    setAiStatus('Model answered', 'done');
  } catch (error) {
    setAiStatus(messageOf(error), 'error');
  }
});

/* ---------------------------------------------------------------------- *
 * Your names
 * ---------------------------------------------------------------------- */

function setNamesStatus(text, tone) {
  els.namesStatus.textContent = text;
  if (tone) els.namesStatus.dataset.tone = tone;
  else delete els.namesStatus.dataset.tone;
}

/** Forget one preferred name: the next import asks the AI for it again. */
function forgetLearnedName(entry) {
  const current = ledger.names || [];
  const next = forgetName(current, entry.from || entry.key);
  if (next === current) return;

  const before = ledger;
  ledger = { ...ledger, names: next };
  if (!saveLedger(ledger)) {
    ledger = before;
    setNamesStatus('This browser would not save. Nothing is being kept on this device.', 'error');
    return;
  }
  renderNames();
  setNamesStatus(`Forgot “${entry.name}”. The next import may ask the AI for that name again.`, '');
}

function renderNames() {
  els.nameList.replaceChildren();
  const names = (Array.isArray(ledger.names) ? ledger.names.slice() : [])
    .sort((a, b) => a.name.localeCompare(b.name));
  els.nameList.hidden = names.length === 0;

  if (names.length === 0) {
    setNamesStatus('No names learned yet. Change a What in Review the read and tap Add.', '');
    return;
  }
  setNamesStatus('', '');

  for (const entry of names) {
    const item = document.createElement('li');
    const pair = document.createElement('div');
    pair.className = 'name-pair';

    const what = document.createElement('div');
    what.className = 'name-what';
    what.textContent = entry.name;

    const key = document.createElement('div');
    key.className = 'name-key';
    key.textContent = `For ${entry.from || entry.key}`;

    pair.append(what, key);

    const forget = document.createElement('button');
    forget.type = 'button';
    forget.className = 'link-button';
    forget.textContent = 'Forget';
    forget.setAttribute('aria-label', `Forget ${entry.name} for ${entry.from || entry.key}`);
    forget.addEventListener('click', () => { forgetLearnedName(entry); });

    item.append(pair, forget);
    els.nameList.append(item);
  }
}

/* ---------------------------------------------------------------------- *
 * The field
 * ---------------------------------------------------------------------- */

/**
 * The day look is glass, and glass shows the field under it. No browser can read
 * the phone's wallpaper, so this asks for the picture once, keeps the four
 * colours it finds, and lets the app paint with them. The picture itself is
 * dropped as soon as it has been read.
 */

function setFieldStatus(text, tone) {
  els.fieldStatus.textContent = text;
  if (tone) els.fieldStatus.dataset.tone = tone;
  else delete els.fieldStatus.dataset.tone;
}

function renderField() {
  els.fieldClear.hidden = !fieldColours;
  els.fieldSwatches.hidden = !fieldColours;
  els.fieldSwatches.replaceChildren();

  if (!fieldColours) return;

  for (const colour of [fieldColours.base, fieldColours.a, fieldColours.b, fieldColours.c]) {
    const chip = document.createElement('span');
    chip.className = 'field-swatch';
    chip.style.background = colour;
    els.fieldSwatches.append(chip);
  }
}

/** The picture as an <img>, so whatever Safari can show — a HEIC from Photos
 *  among them — is what gets sampled. */
function pictureFrom(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();

    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That file could not be read as a picture.'));
    };

    image.src = url;
  });
}

/**
 * The middle square of the picture, shrunk to 64 by 64 and handed to field.js.
 * A wallpaper's edges are where the clock and the dock sit, and they are the
 * part least like the colour the screen actually is.
 */
function coloursOf(image) {
  const side = 64;
  const box = Math.min(image.naturalWidth, image.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = side;
  canvas.height = side;

  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(
    image,
    (image.naturalWidth - box) / 2,
    (image.naturalHeight - box) / 2,
    box,
    box,
    0,
    0,
    side,
    side,
  );

  return sampleField(context.getImageData(0, 0, side, side).data);
}

els.fieldFile.addEventListener('change', async () => {
  const file = els.fieldFile.files && els.fieldFile.files[0];
  els.fieldFile.value = '';
  if (!file) return;

  setFieldStatus('Reading the picture…', '');

  try {
    const field = coloursOf(await pictureFrom(file));
    if (!field) throw new Error('That picture has no colours to take.');

    if (!saveField(field)) {
      setFieldStatus('This browser would not keep the colours. Nothing is being saved on this device.', 'error');
      return;
    }

    fieldColours = field;
    renderField();
    setFieldStatus('Field set. Open SumDay by day to see it; the night look does not use it.', 'done');
  } catch (error) {
    setFieldStatus(messageOf(error), 'error');
  }
});

els.fieldClear.addEventListener('click', () => {
  forgetField();
  fieldColours = null;
  renderField();
  setFieldStatus('Back to SumDay’s own colours.', '');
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
renderNames();
renderField();

if (vault) {
  // A save the app made on its own can fail with this page shut, so the reason
  // was kept for this page to show.
  if (vault.lastError) setVaultStatus(vault.lastError, 'error');
  else if (vault.lastSavedAt) setVaultStatus(`Last saved to the vault · ${whenSaved(vault.lastSavedAt)}`, '');
}

if (!saveLedger(ledger)) {
  els.storageNote.textContent = 'This browser will not keep data for this site, so nothing is remembered. Try a normal (not private) window.';
}

/* ---------------------------------------------------------------------- *
 * Offline
 * ---------------------------------------------------------------------- */

// The Data page lives in the same worker's snapshot as the app, so it registers
// the worker itself too: a new build reaches this page without the app opening
// first. A browser without a worker still runs the page, only not offline.
if ('serviceWorker' in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) window.location.reload();
  });

  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {});
}
