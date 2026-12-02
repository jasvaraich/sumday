/**
 * Node test for the vault's own logic — no network, no browser:
 *
 *     node --test tests/
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { vaultSettings, encodeBase64, decodeBase64 } from '../vault.js';
import { backupToText } from '../backup.js';

const TOKEN = 'github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz';

test('a token and owner/repo make settings', () => {
  assert.deepEqual(vaultSettings({ token: TOKEN, repository: 'someone/sumday-data' }), {
    owner: 'someone',
    repo: 'sumday-data',
    token: TOKEN,
  });
});

test('a pasted github.com address works too, and a .git suffix is dropped', () => {
  const cases = [
    ['https://github.com/someone/sumday-data', 'someone', 'sumday-data'],
    ['https://github.com/someone/sumday-data.git', 'someone', 'sumday-data'],
    ['github.com/someone/sumday-data', 'someone', 'sumday-data'],
    ['https://github.com/someone/sumday-data/', 'someone', 'sumday-data'],
    ['https://www.github.com/someone/sumday-data', 'someone', 'sumday-data'],
    ['   someone/sumday-data   ', 'someone', 'sumday-data'],
    ['someone/sumday.data', 'someone', 'sumday.data'],
  ];

  for (const [repository, owner, repo] of cases) {
    const settings = vaultSettings({ token: TOKEN, repository });
    assert.equal(settings.owner, owner, repository);
    assert.equal(settings.repo, repo, repository);
  }
});

test('what is not a token or a repository is refused, in words', () => {
  assert.throws(() => vaultSettings({ token: '', repository: 'someone/sumday-data' }), /token/i);
  assert.throws(() => vaultSettings({ token: 'short', repository: 'someone/sumday-data' }), /token/i);
  assert.throws(() => vaultSettings({ token: 'not a token at all, sorry', repository: 'someone/sumday-data' }), /token/i);
  assert.throws(() => vaultSettings({ token: TOKEN, repository: 'sumday-data' }), /repository/i);
  assert.throws(() => vaultSettings({ token: TOKEN, repository: 'someone/sumday-data/extra' }), /repository/i);
  assert.throws(() => vaultSettings({ token: TOKEN, repository: 'https://gitlab.com/someone/sumday-data' }), /repository/i);
});

test('a backup survives the vault encoding, accents and all', () => {
  const source = {
    transactions: [{
      date: '2026-09-24',
      merchant: 'Café Olé — ¥ store',
      amountCents: 2450,
      currencyCode: 'CAD',
      dateSource: '3 hours ago',
    }],
    incomes: [],
  };

  const text = backupToText(source, new Date('2026-09-24T12:00:00Z'));
  const round = decodeBase64(encodeBase64(text));

  assert.equal(round, text);
  assert.equal(JSON.parse(round).transactions[0].merchant, 'Café Olé — ¥ store');
});

test('the encoding survives the line breaks GitHub puts in its replies', () => {
  const text = '{"app":"sumday","transactions":[]}';
  const wrapped = encodeBase64(text).replace(/(.{4})/g, '$1\n');
  assert.equal(decodeBase64(wrapped), text);
});
