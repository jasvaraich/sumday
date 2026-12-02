/**
 * SumDay — the vault: an automatic copy of the ledger in a private GitHub
 * repository you own.
 *
 * Nothing here touches the DOM or the ledger document. Settings are
 * { owner, repo, token }; the copy is one file, `ledger.json`, written in the
 * same shape as a backup file, so restoring reuses the backup readers as they
 * are. The token lives on the device and never enters the file.
 *
 * Three requests at most per save: read the file's current sha, then write it.
 */

const API = 'https://api.github.com';
const FILE = 'ledger.json';
const API_VERSION = '2022-11-28';
const TOKEN_RE = /^[A-Za-z0-9_]{20,}$/;

/**
 * Settings from what was typed: a token, and a repository given either as
 * "owner/repo" or as a github.com address. Throws a TypeError saying what is
 * wrong, in words, for the person typing it.
 *
 * @returns {{owner: string, repo: string, token: string}}
 */
export function vaultSettings(input = {}) {
  const token = String(input.token || '').trim();
  if (!TOKEN_RE.test(token)) {
    throw new TypeError('That does not look like a GitHub token. Copy the whole thing, starting with github_pat_.');
  }

  const repository = String(input.repository || '').trim();
  const match = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\/?$/i.exec(repository)
    || /^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/.exec(repository);
  if (!match) {
    throw new TypeError('Give the repository as your-name/sumday-data, or paste its github.com address.');
  }

  const repo = match[2].replace(/\.git$/i, '');
  if (!repo) {
    throw new TypeError('Give the repository as your-name/sumday-data, or paste its github.com address.');
  }
  return { owner: match[1], repo, token };
}

/**
 * The vault's file, as text. A vault that has never been written to comes back
 * as `{ exists: false, text: '' }` — but only after checking the repository is
 * visible at all, so a wrong name or a token without access is not mistaken for
 * an empty vault.
 */
export async function vaultRead(settings) {
  const response = await call(settings, 'GET');

  if (response.ok) {
    const body = await response.json();
    return { exists: true, text: decodeBase64(String(body.content || '')) };
  }
  if (response.status === 404) {
    await assertRepository(settings);
    return { exists: false, text: '' };
  }
  throw errorFor(response);
}

/**
 * Write the whole ledger to the vault, replacing what is there: the vault is a
 * mirror of this phone, not a merge. Returns when it was saved.
 *
 * @returns {{savedAt: string}}
 */
export async function vaultWrite(settings, backup) {
  const savedAt = String(backup && backup.exportedAt ? backup.exportedAt : new Date().toISOString());

  let sha = '';
  const current = await call(settings, 'GET');
  if (current.ok) {
    const body = await current.json();
    sha = String(body.sha || '');
  } else if (current.status === 404) {
    await assertRepository(settings);
  } else {
    throw errorFor(current);
  }

  const payload = {
    message: `SumDay ledger ${savedAt}`,
    content: encodeBase64(JSON.stringify(backup, null, 2)),
  };
  if (sha) payload.sha = sha;

  const written = await call(settings, 'PUT', payload);
  if (!written.ok) throw errorFor(written);
  return { savedAt };
}

/* ------------------------------------------------------------------------- *
 * Encoding
 * ------------------------------------------------------------------------- */

/** Text to base64. Bytes, not characters, so an accented merchant survives. */
export function encodeBase64(text) {
  const bytes = new TextEncoder().encode(String(text));
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

/** Base64 back to text, ignoring the line breaks GitHub puts in its replies. */
export function decodeBase64(base64) {
  const binary = atob(String(base64 || '').replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new TextDecoder().decode(bytes);
}

/* ------------------------------------------------------------------------- *
 * Talking to GitHub
 * ------------------------------------------------------------------------- */

function authHeaders(settings) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${settings.token}`,
    'X-GitHub-Api-Version': API_VERSION,
  };
}

async function call(settings, method, body) {
  const url = `${API}/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(settings.repo)}/contents/${FILE}`;
  const headers = authHeaders(settings);
  const options = { method, headers };
  if (body) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  try {
    return await fetch(url, options);
  } catch (error) {
    throw new TypeError('Could not reach GitHub. Check the connection and try again.');
  }
}

/** Is the repository there at all? Called only when the file was not found. */
async function assertRepository(settings) {
  const url = `${API}/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(settings.repo)}`;
  let response;
  try {
    response = await fetch(url, { method: 'GET', headers: authHeaders(settings) });
  } catch (error) {
    throw new TypeError('Could not reach GitHub. Check the connection and try again.');
  }

  if (response.ok) return;
  if (response.status === 404) {
    throw new TypeError(
      `GitHub cannot see ${settings.owner}/${settings.repo} with this token. Check the name, and that the token lists this repository.`,
    );
  }
  throw errorFor(response);
}

function errorFor(response) {
  if (response.status === 401) {
    return new TypeError('GitHub refused that token. It may have expired or been revoked.');
  }
  if (response.status === 403) {
    return new TypeError('GitHub said no (403). Check the token still has Contents: read and write on that repository.');
  }
  if (response.status === 404) {
    return new TypeError('GitHub cannot find that repository or file with this token.');
  }
  if (response.status === 409 || response.status === 422) {
    return new TypeError('The vault changed while it was being saved. Tap Save now again.');
  }
  return new TypeError(`GitHub said ${response.status}.`);
}
