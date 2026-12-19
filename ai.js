/**
 * SumDay — the AI: one free OpenRouter model, asked one thing at a time.
 *
 * Nothing here touches the DOM or the ledger. Settings are { key, model }: the
 * key is the person's own free OpenRouter key, kept on the phone with the other
 * settings, and the model is a free model's id (a `:free` id on OpenRouter).
 * The one request is an OpenAI-compatible chat completion: a short system
 * line, the message, and a few dozen words back at most. It is sent only when
 * a button is tapped; with no key nothing leaves the phone.
 */

const API = 'https://openrouter.ai/api/v1/chat/completions';
const KEY_RE = /^[A-Za-z0-9_.-]{20,}$/;
const MODEL_RE = /^\S+\/\S+$/;
const TIMEOUT_MS = 45000;

/** The most words the model is allowed to send back: a few dozen, no more. */
const MAX_TOKENS = 120;

/** A free OpenRouter model — the one the field starts with until it is changed. */
export const DEFAULT_AI_MODEL = 'google/gemma-4-31b-it:free';

/**
 * Settings from what was typed: the key and the model id, trimmed. An empty
 * model takes the free default. Throws a TypeError saying what is wrong, in
 * words, for the person typing it.
 *
 * @returns {{key: string, model: string}}
 */
export function aiSettings(input = {}) {
  const key = String(input.key || '').trim();
  if (!key) {
    throw new TypeError('Paste a free OpenRouter key first.');
  }
  if (!KEY_RE.test(key)) {
    throw new TypeError('That does not look like an OpenRouter key. Copy the whole thing, starting with sk-or-v1-.');
  }

  const model = String(input.model || '').trim() || DEFAULT_AI_MODEL;
  if (!MODEL_RE.test(model)) {
    throw new TypeError('That does not look like a model id. Copy one from OpenRouter, like google/gemma-4-31b-it:free.');
  }
  return { key, model };
}

/**
 * Ask the model one thing and get its words back: one OpenAI-compatible chat
 * request with one short system line, the message, and a cap on the answer.
 * Throws a TypeError whose message is a plain sentence the page can show as
 * it is: no key, no signal, a refused key, a busy model, or no words back.
 *
 * @param {{key: string, model: string}} settings
 * @param {string} system    The one short line that sets how it should answer.
 * @param {string} message   What to ask.
 * @param {{maxTokens?: number}} [options]
 * @returns {Promise<string>}
 */
export async function aiAsk(settings, system, message, options = {}) {
  const maxTokens = Math.max(1, Math.round(Number(options.maxTokens) || MAX_TOKENS));
  const body = {
    model: String(settings && settings.model ? settings.model : DEFAULT_AI_MODEL),
    messages: [
      { role: 'system', content: String(system || '') },
      { role: 'user', content: String(message || '') },
    ],
    max_tokens: maxTokens,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  let response;
  try {
    response = await fetch(API, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${settings && settings.key ? settings.key : ''}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw new TypeError('The model took too long to answer. Try again.');
    }
    throw new TypeError('Could not reach the model. Check the connection and try again.');
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) throw errorFor(response);

  let data;
  try {
    data = await response.json();
  } catch (error) {
    throw new TypeError('The model sent an answer that could not be read.');
  }

  if (data && data.error) {
    const detail = data.error.message ? String(data.error.message) : '';
    throw new TypeError(detail || 'The model could not answer. Try again.');
  }

  const answer = data && data.choices && data.choices[0] && data.choices[0].message;
  const content = answer ? textOf(answer.content) : '';
  if (!content) throw new TypeError('The model answered with nothing. Try again.');
  return content;
}

/**
 * The smallest question a model can be asked — reply with OK — so the page can
 * tell a good key from a refused one. Resolves with its answer, or throws the
 * plain reason it could not.
 */
export async function aiCheck(settings) {
  return aiAsk(
    settings,
    'You are checking a connection. Answer in one word.',
    'Reply with OK.',
    { maxTokens: 16 },
  );
}

/** The words of a reply, whether the service sent one string or parts. */
function textOf(content) {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join(' ')
    .trim();
}

function errorFor(response) {
  if (response.status === 401) {
    return new TypeError('OpenRouter refused that key. Check it is right, and that it has not been revoked.');
  }
  if (response.status === 402) {
    return new TypeError('That model asked for credit. Pick a free model id ending in :free.');
  }
  if (response.status === 403) {
    return new TypeError('OpenRouter said no (403). Check the key can use that model.');
  }
  if (response.status === 404) {
    return new TypeError('OpenRouter cannot find that model id, or it is not free. Check the id on openrouter.ai.');
  }
  if (response.status === 429) {
    return new TypeError('The free model is busy right now. Wait a moment and try again.');
  }
  if (response.status >= 500) {
    return new TypeError('The model is not answering right now. Try again in a moment.');
  }
  return new TypeError(`OpenRouter said ${response.status}.`);
}
