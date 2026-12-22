/**
 * Node test for the AI module — no network: the one fetch is replaced:
 *
 *     node --test tests/
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { aiSettings, aiAsk, aiCheck, aiTidy, DEFAULT_AI_MODEL, DEFAULT_GEMINI_MODEL } from '../ai.js';

// Written without 64 hex digits after the prefix, so secret scanning on GitHub
// never takes this made-up key for a real one.
const KEY = 'sk-or-v1-test-key-not-a-real-key';
const GEMINI_KEY = 'AIza-test-key-not-a-real';
// A new auth key from AI Studio: AQ. and 53 characters, written short here so
// secret scanning never takes it for a real one.
const AQ_KEY = 'AQ.test-key-not-a-real-key';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('a key is trimmed, and an empty model takes each free one', () => {
  assert.deepEqual(aiSettings({ key: `  ${KEY}  `, model: '   ' }), {
    key: KEY,
    model: DEFAULT_AI_MODEL,
    geminiKey: '',
    geminiModel: DEFAULT_GEMINI_MODEL,
  });
  assert.deepEqual(
    aiSettings({
      key: KEY,
      model: 'google/gemma-4-31b-it:free',
      geminiKey: ` ${GEMINI_KEY} `,
      geminiModel: 'gemini-3.1-flash-lite',
    }),
    {
      key: KEY,
      model: 'google/gemma-4-31b-it:free',
      geminiKey: GEMINI_KEY,
      geminiModel: 'gemini-3.1-flash-lite',
    },
  );
  assert.deepEqual(aiSettings({ geminiKey: GEMINI_KEY }), {
    key: '',
    model: DEFAULT_AI_MODEL,
    geminiKey: GEMINI_KEY,
    geminiModel: DEFAULT_GEMINI_MODEL,
  });
});

test('a new AQ. Google AI Studio key is accepted', () => {
  assert.deepEqual(aiSettings({ geminiKey: AQ_KEY }), {
    key: '',
    model: DEFAULT_AI_MODEL,
    geminiKey: AQ_KEY,
    geminiModel: DEFAULT_GEMINI_MODEL,
  });
});

test('no key, a short key, or a model that is not an id is refused, in words', () => {
  assert.throws(() => aiSettings({ key: '', model: '' }), /key/i);
  assert.throws(() => aiSettings({ key: 'short', model: '' }), /OpenRouter key/i);
  assert.throws(() => aiSettings({ geminiKey: 'short' }), /Google AI Studio key/i);
  assert.throws(() => aiSettings({ key: KEY, model: 'two words' }), /model/i);
  assert.throws(() => aiSettings({ geminiKey: GEMINI_KEY, geminiModel: 'two words' }), /model/i);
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



test('when OpenRouter cannot answer, the Google AI Studio fallback is asked', async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    if (url.startsWith('https://openrouter.ai/')) {
      return jsonResponse({ error: { message: 'Rate limit exceeded: free-models-per-day' } }, 429);
    }
    return jsonResponse({ choices: [{ message: { content: 'OK' } }] });
  };
  let reply;
  try {
    reply = await aiCheck({
      key: KEY,
      model: DEFAULT_AI_MODEL,
      geminiKey: GEMINI_KEY,
      geminiModel: '',
    });
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(reply, 'OK');
  assert.equal(calls.length, 2, 'OpenRouter once, then the fallback');
  assert.equal(calls[0].url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(calls[1].url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
  assert.equal(calls[1].options.headers.Authorization, `Bearer ${GEMINI_KEY}`);
  const body = JSON.parse(calls[1].options.body);
  assert.equal(body.model, DEFAULT_GEMINI_MODEL);
  assert.ok(body.max_tokens >= 1024, 'room to think and still answer');
});

test('a Google AI Studio key alone is enough for the AI', async () => {
  const original = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(url);
    return jsonResponse({ choices: [{ message: { content: 'OK' } }] });
  };
  try {
    assert.equal(await aiCheck({ geminiKey: GEMINI_KEY }), 'OK');
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(urls, [
    'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  ]);
});

test('a Google AI Studio reply wrapped in a list is read', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify([
    { choices: [{ message: { content: 'OK' } }] },
  ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  try {
    assert.equal(await aiCheck({ geminiKey: GEMINI_KEY }), 'OK');
  } finally {
    globalThis.fetch = original;
  }
});

test('a refused Google AI Studio key says so plainly', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    // Google's OpenAI-compatible endpoint wraps its error reply in a list.
    return new Response(JSON.stringify([{
      error: { code: 400, message: 'Please pass a valid API key', status: 'INVALID_ARGUMENT' },
    }]), { status: 400, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    await assert.rejects(
      () => aiCheck({ key: '', model: DEFAULT_AI_MODEL, geminiKey: GEMINI_KEY }),
      /Google AI Studio refused that key/i,
    );
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(calls, 1, 'a refused key is not asked again on the next model');
});

test('a Google AI Studio daily quota stops at midnight Pacific', async () => {
  const original = globalThis.fetch;
  const models = [];
  globalThis.fetch = async (url, options) => {
    models.push(JSON.parse(options.body).model);
    return jsonResponse({
      error: {
        message: "Quota exceeded for quota metric 'Generate Content API requests per day'",
        status: 'RESOURCE_EXHAUSTED',
      },
    }, 429);
  };
  try {
    await assert.rejects(
      () => aiCheck({ geminiKey: GEMINI_KEY, geminiModel: DEFAULT_GEMINI_MODEL }),
      /midnight Pacific/i,
    );
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(models, [DEFAULT_GEMINI_MODEL, 'gemini-3.1-flash-lite']);
});

test('when both services fail, both reasons are said', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (url.startsWith('https://openrouter.ai/')) {
      return jsonResponse({ error: { message: 'Rate limit exceeded: free-models-per-day' } }, 429);
    }
    return jsonResponse({ error: { message: 'API key not valid.' } }, 400);
  };
  try {
    await assert.rejects(
      () => aiCheck({
        key: KEY,
        model: DEFAULT_AI_MODEL,
        geminiKey: GEMINI_KEY,
        geminiModel: DEFAULT_GEMINI_MODEL,
      }),
      /OpenRouter: .*used up.*Google AI Studio: .*refused that key/i,
    );
  } finally {
    globalThis.fetch = original;
  }
});

test('a tidy asks Google AI Studio first when its key is saved', async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, model: body.model, max: body.max_tokens, auth: options.headers.Authorization });
    return jsonResponse([{ choices: [{ message: { content: '1. Coffee' } }] }]);
  };
  let names;
  try {
    names = await aiTidy({
      key: KEY,
      model: DEFAULT_AI_MODEL,
      geminiKey: GEMINI_KEY,
      geminiModel: DEFAULT_GEMINI_MODEL,
    }, [
      { name: 'SQ *COFFEE 123', amountText: '4.50', currencyCode: 'CAD' },
    ]);
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(names, ['Coffee']);
  assert.equal(calls.length, 1, 'OpenRouter is not asked when Google AI Studio answers');
  assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
  assert.equal(calls[0].auth, `Bearer ${GEMINI_KEY}`);
  assert.equal(calls[0].model, DEFAULT_GEMINI_MODEL);
  assert.ok(calls[0].max >= 1024);
});

test('a tidy asks OpenRouter free models when Google AI Studio cannot answer', async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, model: body.model });
    if (url.startsWith('https://generativelanguage.googleapis.com/')) {
      return jsonResponse({
        error: { message: 'Quota exceeded for quota metric Generate Content API requests per day' },
      }, 429);
    }
    return jsonResponse({ choices: [{ message: { content: '1. Coffee' } }] });
  };
  let names;
  try {
    names = await aiTidy({
      key: KEY,
      model: DEFAULT_AI_MODEL,
      geminiKey: GEMINI_KEY,
      geminiModel: DEFAULT_GEMINI_MODEL,
    }, [
      { name: 'SQ *COFFEE 123', amountText: '4.50', currencyCode: 'CAD' },
    ]);
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(names, ['Coffee']);
  assert.deepEqual(calls.map((call) => call.model), [
    DEFAULT_GEMINI_MODEL,
    'gemini-3.1-flash-lite',
    DEFAULT_AI_MODEL,
  ]);
});

test('a tidy falls back to OpenRouter when Google AI Studio refuses its key', async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    if (url.startsWith('https://generativelanguage.googleapis.com/')) {
      return jsonResponse([{
        error: { code: 400, message: 'Please pass a valid API key', status: 'INVALID_ARGUMENT' },
      }], 400);
    }
    return jsonResponse({ choices: [{ message: { content: '1. Coffee' } }] });
  };
  let names;
  try {
    names = await aiTidy({
      key: KEY,
      model: DEFAULT_AI_MODEL,
      geminiKey: GEMINI_KEY,
      geminiModel: DEFAULT_GEMINI_MODEL,
    }, [
      { name: 'SQ *COFFEE 123', amountText: '4.50', currencyCode: 'CAD' },
    ]);
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(names, ['Coffee']);
  assert.deepEqual(calls, [
    'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    'https://openrouter.ai/api/v1/chat/completions',
  ]);
});
