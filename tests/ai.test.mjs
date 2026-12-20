/**
 * Node test for the AI module — no network: the one fetch is replaced:
 *
 *     node --test tests/
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { aiSettings, aiAsk, aiCheck, aiTidy, DEFAULT_AI_MODEL } from '../ai.js';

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

test('a busy free model is tried again on another free model', async () => {
  const original = globalThis.fetch;
  const models = [];
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    models.push(body.model);
    if (models.length === 1) {
      return jsonResponse({ error: { message: 'Provider returned error' } }, 429);
    }
    return jsonResponse({ choices: [{ message: { content: 'OK' } }] });
  };
  let reply;
  try {
    reply = await aiCheck({ key: KEY, model: DEFAULT_AI_MODEL });
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(reply, 'OK');
  assert.deepEqual(models, [DEFAULT_AI_MODEL, 'google/gemma-4-26b-a4b-it:free']);
});

test('when every free model is busy, each is tried once and the reason says so', async () => {
  const original = globalThis.fetch;
  const models = [];
  globalThis.fetch = async (url, options) => {
    models.push(JSON.parse(options.body).model);
    return jsonResponse({ error: { message: 'Provider returned error' } }, 429);
  };
  try {
    await assert.rejects(
      () => aiCheck({ key: KEY, model: DEFAULT_AI_MODEL }),
      /free models are busy/i,
    );
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(models, [
    DEFAULT_AI_MODEL,
    'google/gemma-4-26b-a4b-it:free',
    'nvidia/nemotron-3.5-lightning:free',
    'openrouter/free',
  ]);
});

test('a reply that only reasoned is still words back', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => jsonResponse({
    choices: [{ message: { content: '', reasoning: 'OK' } }],
  });
  try {
    assert.equal(await aiCheck({ key: KEY, model: DEFAULT_AI_MODEL }), 'OK');
  } finally {
    globalThis.fetch = original;
  }
});

test('a free-model limit whose reset is an hour away names the day', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({ error: { message: 'Rate limit exceeded' } }), {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'X-RateLimit-Limit': '50',
        'X-RateLimit-Reset': String(Date.now() + 60 * 60 * 1000),
      },
    });
  };
  try {
    await assert.rejects(
      () => aiAsk({ key: KEY, model: DEFAULT_AI_MODEL }, 'Be brief.', 'Reply with OK.'),
      /used up/i,
    );
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(calls, 1);
});

test("the day's free requests are used up, and no second one is spent on a retry", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return jsonResponse({ error: { message: 'Rate limit exceeded: free-models-per-day' } }, 429);
  };
  try {
    await assert.rejects(
      () => aiAsk({ key: KEY, model: DEFAULT_AI_MODEL }, 'Be brief.', 'Reply with OK.'),
      /used up/i,
    );
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(calls, 1);
});

test('the per-minute limit and a paid model each say the plain reason', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => jsonResponse({ error: { message: 'Rate limit exceeded: free-models-per-min' } }, 429);
    await assert.rejects(
      () => aiAsk({ key: KEY, model: DEFAULT_AI_MODEL }, 'Be brief.', 'Reply with OK.'),
      /wait a minute/i,
    );

    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      return jsonResponse({}, 429);
    };
    await assert.rejects(
      () => aiAsk({ key: KEY, model: 'google/gemma-4-31b-it' }, 'Be brief.', 'Reply with OK.'),
      /busy/i,
    );
    assert.equal(calls, 1, 'a paid model is not swapped for a free one');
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

test('a tidy sends only the rows and gets one clean name back for each, by number', async () => {
  const original = globalThis.fetch;
  let sent = null;
  globalThis.fetch = async (url, options) => {
    sent = JSON.parse(options.body);
    return jsonResponse({ choices: [{ message: { content: '1. Coffee\n2. Harbour Tickets' } }] });
  };
  let names;
  try {
    names = await aiTidy({ key: KEY, model: DEFAULT_AI_MODEL }, [
      { name: 'SQ *COFFEE 123', amountText: '4.50', currencyCode: 'CAD' },
      { name: '', amountText: '3.00', currencyCode: 'CAD' },
      { name: 'Harbour Tickets', amountText: '24.50', currencyCode: 'CAD' },
    ]);
  } finally {
    globalThis.fetch = original;
  }

  assert.deepEqual(names, ['Coffee', '', 'Harbour Tickets']);
  const message = sent.messages[1].content;
  assert.match(message, /^1\. SQ \*COFFEE 123 \| 4\.50 CAD$/m);
  assert.match(message, /^2\. Harbour Tickets \| 24\.50 CAD$/m);
  assert.ok(!message.includes('3.00'), 'a row with no name is not sent');
});

test('a tidy takes names back with quotes, bullets and a repeated amount cleaned off', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => jsonResponse({
    choices: [{ message: { content: '**1) “Coffee.”**\n- 2. Maple Corner Mall | 8.90 CAD' } }],
  });
  let names;
  try {
    names = await aiTidy({ key: KEY, model: DEFAULT_AI_MODEL }, [
      { name: 'SQ *COFFEE 123', amountText: '4.50', currencyCode: 'CAD' },
      { name: 'MAPLE CORNER MALL 042', amountText: '8.90', currencyCode: 'CAD' },
    ]);
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(names, ['Coffee', 'Maple Corner Mall']);
});

test('a model outline is not taken for shop names', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => jsonResponse({
    choices: [{ message: { content: '1. Analyze User Input\n2. Examine Each Row' } }],
  });
  try {
    await assert.rejects(
      () => aiTidy({ key: KEY, model: DEFAULT_AI_MODEL }, [
        { name: 'Shell', amountText: '12.27', currencyCode: 'CAD' },
        { name: 'Guru India Restaurant', amountText: '15.74', currencyCode: 'CAD' },
      ]),
      /could not be read/i,
    );
  } finally {
    globalThis.fetch = original;
  }
});

test('an outline before the tidied names is skipped for the names', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => jsonResponse({
    choices: [{
      message: {
        content: '1. Analyze User Input\n2. Examine Each Row\n1. Coffee\n2. Guru India Restaurant',
      },
    }],
  });
  let names;
  try {
    names = await aiTidy({ key: KEY, model: DEFAULT_AI_MODEL }, [
      { name: 'SQ *COFFEE 123', amountText: '4.50', currencyCode: 'CAD' },
      { name: 'Guru India Restaurant', amountText: '15.74', currencyCode: 'CAD' },
    ]);
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(names, ['Coffee', 'Guru India Restaurant']);
});

test('a tidy takes one name per line when the model drops the numbers', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => jsonResponse({
    choices: [{ message: { content: 'Coffee\nGuru India Restaurant' } }],
  });
  let names;
  try {
    names = await aiTidy({ key: KEY, model: DEFAULT_AI_MODEL }, [
      { name: 'SQ *COFFEE 123', amountText: '4.50', currencyCode: 'CAD' },
      { name: 'Guru India Restaurant', amountText: '15.74', currencyCode: 'CAD' },
    ]);
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(names, ['Coffee', 'Guru India Restaurant']);
});

test('a tidy that only reasoned is checked like any answer', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => jsonResponse({
    choices: [{
      message: {
        content: '',
        reasoning: '1. Analyze User Input\n2. Examine Each Row\n1. Coffee\n2. Guru India Restaurant',
      },
    }],
  });
  let names;
  try {
    names = await aiTidy({ key: KEY, model: DEFAULT_AI_MODEL }, [
      { name: 'SQ *COFFEE 123', amountText: '4.50', currencyCode: 'CAD' },
      { name: 'Guru India Restaurant', amountText: '15.74', currencyCode: 'CAD' },
    ]);
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(names, ['Coffee', 'Guru India Restaurant']);
});

test('a tidy asks the other plain free model when one answer does not fit', async () => {
  const original = globalThis.fetch;
  const models = [];
  globalThis.fetch = async (url, options) => {
    models.push(JSON.parse(options.body).model);
    if (models.length === 1) {
      return jsonResponse({ choices: [{ message: { content: '1. Analyze User Input\n2. Examine Each Row' } }] });
    }
    return jsonResponse({ choices: [{ message: { content: '1. Coffee\n2. Guru India Restaurant' } }] });
  };
  let names;
  try {
    names = await aiTidy({ key: KEY, model: DEFAULT_AI_MODEL }, [
      { name: 'SQ *COFFEE 123', amountText: '4.50', currencyCode: 'CAD' },
      { name: 'Guru India Restaurant', amountText: '15.74', currencyCode: 'CAD' },
    ]);
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(names, ['Coffee', 'Guru India Restaurant']);
  assert.deepEqual(models, [DEFAULT_AI_MODEL, 'google/gemma-4-26b-a4b-it:free']);
});

test('a tidy does not ask the free router for a careful name list', async () => {
  const original = globalThis.fetch;
  const models = [];
  globalThis.fetch = async (url, options) => {
    models.push(JSON.parse(options.body).model);
    return jsonResponse({ choices: [{ message: { content: '1. Coffee\n2. Guru India Restaurant' } }] });
  };
  let names;
  try {
    names = await aiTidy({ key: KEY, model: 'openrouter/free' }, [
      { name: 'SQ *COFFEE 123', amountText: '4.50', currencyCode: 'CAD' },
      { name: 'Guru India Restaurant', amountText: '15.74', currencyCode: 'CAD' },
    ]);
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(names, ['Coffee', 'Guru India Restaurant']);
  assert.deepEqual(models, [DEFAULT_AI_MODEL]);
});

test('a tidy whose answer cannot be read leaves the rows as they were', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => jsonResponse({
    choices: [{ message: { content: 'I could not tidy those, sorry.' } }],
  });
  try {
    await assert.rejects(
      () => aiTidy({ key: KEY, model: DEFAULT_AI_MODEL }, [
        { name: 'SQ *COFFEE 123', amountText: '4.50', currencyCode: 'CAD' },
      ]),
      /could not be read/i,
    );
  } finally {
    globalThis.fetch = original;
  }
});

test('a tidy with no named rows sends nothing at all', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return jsonResponse({});
  };
  let names;
  try {
    names = await aiTidy({ key: KEY, model: DEFAULT_AI_MODEL }, [
      { name: '', amountText: '4.50', currencyCode: 'CAD' },
    ]);
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(names, ['']);
  assert.equal(calls, 0, 'nothing is sent when there is no name to tidy');
});

test("a model's own daily free limit is tried on another free model", async () => {
  const original = globalThis.fetch;
  const models = [];
  globalThis.fetch = async (url, options) => {
    models.push(JSON.parse(options.body).model);
    if (models.length === 1) {
      return jsonResponse({
        error: {
          message: 'Rate limit exceeded: limit_rpd/google/gemma-4-31b-it:free',
          code: 429,
        },
      }, 429);
    }
    return jsonResponse({ choices: [{ message: { content: 'OK' } }] });
  };
  let reply;
  try {
    reply = await aiCheck({ key: KEY, model: DEFAULT_AI_MODEL });
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(reply, 'OK');
  assert.deepEqual(models, [DEFAULT_AI_MODEL, 'google/gemma-4-26b-a4b-it:free']);
});

test("when every free model is at its own daily cap, the day's limit is named", async () => {
  const original = globalThis.fetch;
  const models = [];
  globalThis.fetch = async (url, options) => {
    const model = JSON.parse(options.body).model;
    models.push(model);
    return jsonResponse({
      error: { message: `Rate limit exceeded: limit_rpd/${model}`, code: 429 },
    }, 429);
  };
  try {
    await assert.rejects(
      () => aiCheck({ key: KEY, model: DEFAULT_AI_MODEL }),
      /used up/i,
    );
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(models, [
    DEFAULT_AI_MODEL,
    'google/gemma-4-26b-a4b-it:free',
    'nvidia/nemotron-3.5-lightning:free',
    'openrouter/free',
  ]);
});

test('an account-wide free daily allowance stops without asking another model', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return jsonResponse({
      error: {
        message: 'Rate limit exceeded',
        code: 429,
        metadata: { limit_source: 'openrouter_free_tier_daily' },
      },
    }, 429);
  };
  try {
    await assert.rejects(
      () => aiCheck({ key: KEY, model: DEFAULT_AI_MODEL }),
      /used up/i,
    );
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(calls, 1, 'the account cap covers every free model');
});

test('a busy first free model leaves a tidy to the next plain one', async () => {
  const original = globalThis.fetch;
  const models = [];
  globalThis.fetch = async (url, options) => {
    models.push(JSON.parse(options.body).model);
    if (models.length === 1) {
      return jsonResponse({ error: { message: 'Provider returned error' } }, 429);
    }
    return jsonResponse({ choices: [{ message: { content: '1. Coffee' } }] });
  };
  let names;
  try {
    names = await aiTidy({ key: KEY, model: DEFAULT_AI_MODEL }, [
      { name: 'SQ *COFFEE 123', amountText: '4.50', currencyCode: 'CAD' },
    ]);
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(names, ['Coffee']);
  assert.deepEqual(models, [DEFAULT_AI_MODEL, 'google/gemma-4-26b-a4b-it:free']);
});

test("a tidy whose free models are at their daily cap names the day's limit", async () => {
  const original = globalThis.fetch;
  const models = [];
  globalThis.fetch = async (url, options) => {
    const model = JSON.parse(options.body).model;
    models.push(model);
    return jsonResponse({
      error: { message: `Rate limit exceeded: limit_rpd/${model}`, code: 429 },
    }, 429);
  };
  try {
    await assert.rejects(
      () => aiTidy({ key: KEY, model: DEFAULT_AI_MODEL }, [
        { name: 'SQ *COFFEE 123', amountText: '4.50', currencyCode: 'CAD' },
      ]),
      /used up/i,
    );
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(models, [DEFAULT_AI_MODEL, 'google/gemma-4-26b-a4b-it:free']);
});
