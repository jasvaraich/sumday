/**
 * Node test for the AI module — no network: the one fetch is replaced:
 *
 *     node --test tests/
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { aiSettings, aiAsk, aiCheck, DEFAULT_AI_MODEL } from '../ai.js';

// Written without 64 hex digits after the prefix, so secret scanning on GitHub
// never takes this made-up key for a real one.
const KEY = 'sk-or-v1-test-key-not-a-real-key';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('a key is trimmed, and an empty model takes the free one', () => {
  assert.deepEqual(aiSettings({ key: `  ${KEY}  `, model: '   ' }), { key: KEY, model: DEFAULT_AI_MODEL });
  assert.deepEqual(
    aiSettings({ key: KEY, model: 'google/gemma-4-31b-it:free' }),
    { key: KEY, model: 'google/gemma-4-31b-it:free' },
  );
});

test('no key, a key too short, or a model that is not an id is refused, in words', () => {
  assert.throws(() => aiSettings({ key: '', model: '' }), /key/i);
  assert.throws(() => aiSettings({ key: 'short', model: '' }), /key/i);
  assert.throws(() => aiSettings({ key: KEY, model: 'two words' }), /model/i);
});

test('one chat request carries the free model, the system line and the words', async () => {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return jsonResponse({ choices: [{ message: { content: ' OK ' } }] });
  };
  try {
    const reply = await aiAsk({ key: KEY, model: DEFAULT_AI_MODEL }, 'Answer in a few words.', 'Reply with OK.');
    assert.equal(reply, 'OK');
  } finally {
    globalThis.fetch = original;
  }

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers.Authorization, `Bearer ${KEY}`);
  const body = JSON.parse(calls[0].options.body);
  assert.equal(body.model, DEFAULT_AI_MODEL);
  assert.deepEqual(body.messages, [
    { role: 'system', content: 'Answer in a few words.' },
    { role: 'user', content: 'Reply with OK.' },
  ]);
  assert.equal(body.max_tokens, 120, 'a few dozen words at most');
});

test('the check asks the smallest question and takes the words back', async () => {
  let body = null;
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    body = JSON.parse(options.body);
    return jsonResponse({ choices: [{ message: { content: 'OK' } }] });
  };
  let reply;
  try {
    reply = await aiCheck({ key: KEY, model: DEFAULT_AI_MODEL });
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(reply, 'OK');
  assert.ok(body.max_tokens <= 20);
  assert.match(body.messages[1].content, /OK/);
});

test('a reply sent as parts is joined into one line', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => jsonResponse({
    choices: [{ message: { content: [{ type: 'text', text: 'OK' }] } }],
  });
  try {
    assert.equal(
      await aiAsk({ key: KEY, model: DEFAULT_AI_MODEL }, 'Be brief.', 'Reply with OK.'),
      'OK',
    );
  } finally {
    globalThis.fetch = original;
  }
});

test('a refused key, a busy model and no signal each come back as one plain sentence', async () => {
  const original = globalThis.fetch;
  const settings = { key: KEY, model: DEFAULT_AI_MODEL };
  try {
    globalThis.fetch = async () => jsonResponse({ error: { message: 'bad' } }, 401);
    await assert.rejects(() => aiAsk(settings, 'Be brief.', 'Reply with OK.'), /refused that key/i);

    globalThis.fetch = async () => jsonResponse({}, 429);
    await assert.rejects(() => aiAsk(settings, 'Be brief.', 'Reply with OK.'), /busy/i);

    globalThis.fetch = async () => { throw new TypeError('Load failed'); };
    await assert.rejects(() => aiAsk(settings, 'Be brief.', 'Reply with OK.'), /could not reach/i);

    globalThis.fetch = async () => jsonResponse({ choices: [{ message: { content: '  ' } }] });
    await assert.rejects(() => aiAsk(settings, 'Be brief.', 'Reply with OK.'), /answered with nothing/i);
  } finally {
    globalThis.fetch = original;
  }
});
