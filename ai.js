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

/** The Free Models Router: a free id that fans out across free models. */
const FREE_ROUTER = 'openrouter/free';

/**
 * Other free models, tried in order when the one asked for is busy. Every id
 * here is free on OpenRouter, so a fallback can never cost credits.
 */
const FALLBACK_AI_MODELS = [
  'google/gemma-4-26b-a4b-it:free',
  'nvidia/nemotron-3.5-lightning:free',
  'openrouter/free',
];

/**
 * Free models that answer in plain text without thinking first. A tidy asks
 * these in turn, so one model's odd answer is not the end of it.
 */
const TIDY_MODELS = [
  DEFAULT_AI_MODEL,
  'google/gemma-4-26b-a4b-it:free',
];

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
 * @param {{maxTokens?: number, allowReasoning?: boolean, model?: string, fallbacks?: string[]}} [options]
 * @returns {Promise<string>}
 */
export async function aiAsk(settings, system, message, options = {}) {
  const maxTokens = Math.max(1, Math.round(Number(options.maxTokens) || MAX_TOKENS));
  const allowReasoning = Boolean(options.allowReasoning);
  const model = String(options.model || (settings && settings.model) || DEFAULT_AI_MODEL);
  const fallbacks = options.fallbacks === undefined ? FALLBACK_AI_MODELS : options.fallbacks;

  try {
    return await askModel(settings, model, system, message, maxTokens, allowReasoning);
  } catch (error) {
    if (!error || !error.busy || !isFreeModel(model) || !Array.isArray(fallbacks)) throw error;

    // A busy free model, or one whose own free requests for today are used up
    // (limit_rpd), is about that one model: the other free models still
    // answer. Try each once, in order, before saying none of them would. The
    // account's own daily allowance (free-models-per-day) and the minute's
    // limit come back without the busy mark, so they are reported as they
    // are and no request is spent on a retry.
    let day = error.day ? error : null;
    for (const next of fallbacks) {
      if (next === model) continue;
      try {
        return await askModel(settings, next, system, message, maxTokens, allowReasoning);
      } catch (again) {
        if (!again || !again.busy) throw again;
        if (again.day) day = again;
      }
    }
    if (day) throw day;
    const busy = new TypeError('The free models are busy right now. Wait a moment and try again.');
    busy.busy = true;
    throw busy;
  }
}

/** True for a model id that OpenRouter serves at no cost. */
function isFreeModel(model) {
  return model.endsWith(':free') || model === FREE_ROUTER;
}

async function askModel(settings, model, system, message, maxTokens, allowReasoning = false) {
  const body = {
    model,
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

  if (!response.ok) throw await errorFor(response);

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
  // A model that thinks aloud may spend its whole budget on reasoning and send
  // no content; for a check that reasoning is still the model's answer, but a
  // tidy or a review needs what the model meant to say.
  const content = answer
    ? (textOf(answer.content) || (allowReasoning ? textOf(answer.reasoning) : ''))
    : '';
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
    { maxTokens: 16, allowReasoning: true },
  );
}

/**
 * Tidy the pending rows' shop names, batched: only each row's name, amount
 * and currency go — never a transaction already in the ledger and never the
 * account id — and one clean name comes back per row. A free model whose
 * answer does not fit the rows is followed by the next plain-answering free
 * model; a row left as it was comes back as it was. Throws a TypeError with
 * the plain reason when no answer can be read.
 *
 * @param {{key: string, model: string}} settings
 * @param {{name?: string, amountText?: string, currencyCode?: string}[]} rows
 * @returns {Promise<string[]>} One name for each row, in order.
 */
export async function aiTidy(settings, rows = []) {
  const originals = rows.map((row) => String(row && row.name ? row.name : '').trim());
  const numbered = [];
  rows.forEach((row, index) => {
    const name = originals[index];
    if (!name) return;
    const amount = String(row.amountText || '').trim();
    const currency = String(row.currencyCode || '').trim();
    numbered.push({ index, line: `${numbered.length + 1}. ${name} | ${amount} ${currency}`.trim() });
  });
  if (numbered.length === 0) return originals;

  const system = 'You clean up shop names from a card statement. Reply with only one line per row, numbered the same way and in the same order: each line is just the shop name. Do not write steps, headings or explanations. Remove payment prefixes like SQ * or PP*, store numbers and trailing city names, and keep a name unchanged when it is already clean. For example, "1. SQ *COFFEE 123 | 4.50 CAD" is answered "1. Coffee".';
  const message = numbered.map((entry) => entry.line).join('\n');

  // A free model can answer oddly — an outline, a refusal, an empty answer —
  // so each plain-answering free model is asked in turn until one's names fit.
  let lastError = null;
  for (const model of tidyModels(settings)) {
    let reply;
    try {
      reply = await aiAsk(settings, system, message, {
        model,
        fallbacks: [],
        maxTokens: 1024,
        allowReasoning: true,
      });
    } catch (error) {
      lastError = error;
      if (error && error.busy) continue;
      throw error;
    }

    const names = tidyNamesFrom(reply, originals, numbered);
    if (names) return names;
    lastError = new TypeError('The model sent an answer that could not be read.');
  }
  throw lastError || new TypeError('The model sent an answer that could not be read.');
}

/** The models to ask for a tidy: the chosen free one, then the plain-answering free ones. */
function tidyModels(settings) {
  const chosen = String(settings && settings.model ? settings.model : DEFAULT_AI_MODEL);
  if (!isFreeModel(chosen)) return [chosen];
  const list = chosen === FREE_ROUTER ? [] : [chosen];
  for (const model of TIDY_MODELS) if (!list.includes(model)) list.push(model);
  return list;
}

/** The tidied names a reply gave, by row, or null when it held none that fit. */
function tidyNamesFrom(reply, originals, numbered) {
  const cleaned = String(reply || '').replace(/<think>[\s\S]*?<\/think>/gi, '');
  const tidyLine = (raw) => raw
    .replace(/<[^>]+>/g, '')
    .replace(/\*\*/g, '')
    .replace(/^\s*\|/, '')
    .replace(/\|\s*$/, '')
    .replace(/^\s*(?:[-*•]\s+)?/, '')
    .trim();

  // One numbered line per row; a model's own outline lines are not tidying of
  // the shops on these rows, so looksTidied drops them.
  const candidates = new Map();
  for (const raw of cleaned.split(/\r?\n/)) {
    const match = /^(\d{1,3})\s*[.):\u2013\u2014|-]\s*(.+)$/.exec(tidyLine(raw));
    if (!match) continue;
    const at = Number(match[1]) - 1;
    if (!Number.isInteger(at) || at < 0 || at >= numbered.length) continue;
    const name = cleanShopName(match[2]);
    if (!name || !looksTidied(originals[numbered[at].index], name)) continue;
    const list = candidates.get(at) || [];
    list.push(name);
    candidates.set(at, list);
  }

  const found = new Map();
  for (const [at, list] of candidates) {
    const original = originals[numbered[at].index];
    found.set(at, list.find((name) => name !== original) || list[0]);
  }

  if (found.size === 0) {
    // No usable numbers (a table, a heading, bullets): take the lines that
    // read like a tidy of one of the rows, when there is one for each row.
    const lines = cleaned
      .split(/\r?\n/)
      .map((raw) => cleanShopName(tidyLine(raw).replace(/^\s*\d{1,3}\s*[.):\u2013\u2014|-]\s*/, '')))
      .filter((name) => name && numbered.some((entry) => looksTidied(originals[entry.index], name)));
    if (lines.length === numbered.length
      && numbered.every((entry, at) => looksTidied(originals[entry.index], lines[at]))) {
      numbered.forEach((entry, at) => found.set(at, lines[at]));
    }
  }

  if (found.size === 0) return null;
  const names = originals.slice();
  for (const [at, name] of found) names[numbered[at].index] = name;
  return names;
}

/** A shop name from the model's line: padding, quotes, bullets and a carried amount removed. */
function cleanShopName(text) {
  const cut = String(text || '').split('|')[0];
  const name = cut
    .replace(/^[\s"'“”‘’*•·]+/, '')
    .replace(/[\s"'“”‘’*•·.,;:!?]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name || !/[A-Za-z0-9]/.test(name)) return '';
  return name.length > 60 ? name.slice(0, 60).trim() : name;
}

/** Lower-case, without accents or punctuation, so spelling and prefixes are not the test. */
function foldedShop(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * True when `name` could be a tidying of `from`: the same shop with its
 * prefixes, numbers or cities trimmed off, or the same words abbreviated.
 * A reply about something else entirely (a model's own outline, say) is not one.
 */
function looksTidied(from, name) {
  const original = foldedShop(from);
  const tidied = foldedShop(name);
  if (!original || !tidied) return false;
  if (original === tidied || original.includes(tidied) || tidied.includes(original)) return true;

  const wordsOriginal = original.split(' ').filter((word) => word.length > 1);
  const wordsTidied = tidied.split(' ').filter((word) => word.length > 1);
  if (wordsOriginal.length === 0 || wordsTidied.length === 0) return false;

  return wordsTidied.every((word) => (
    wordsOriginal.some((other) => word === other
      || (Math.min(word.length, other.length) >= 4
        && (word.startsWith(other) || other.startsWith(word))))
  ));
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

async function errorFor(response) {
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
    const { message: said, source } = await errorSaid(response);
    if (/per[- ]min|per minute|limit_rpm|free[- ]models[- ]per[- ]min/i.test(said)) {
      return new TypeError('The free model allows 20 requests a minute. Wait a minute and try again.');
    }

    // OpenRouter's free limits come from two places: the account's own daily
    // allowance (free-models-per-day), which stops every free model until
    // midnight UTC, and a single model's daily cap (limit_rpd/<id>), which
    // stops only that model, so another free model is still worth asking.
    // A free-model limit header comes only from OpenRouter's own free-model
    // limits; a reset an hour away is the day's limit too, one a minute away
    // is the minute's, which the words above already answered.
    const at = resetTime(response);
    const farOff = at > 0 && at - Date.now() > 5 * 60 * 1000;
    const accountDay = source === 'openrouter_free_tier_daily'
      || /free[- ]models[- ]per[- ]day/i.test(said);
    const modelDay = !accountDay && (/limit_rpd/i.test(said) || /daily limit reached/i.test(said));
    if (modelDay) return dayLimitError(at, true);
    if (accountDay || /per[- ]day|per day|daily/i.test(said) || farOff) {
      return dayLimitError(at, false);
    }

    const error = new TypeError('The free model is busy right now. Wait a moment and try again.');
    error.busy = true;
    return error;
  }
  if (response.status >= 500) {
    return new TypeError('The model is not answering right now. Try again in a moment.');
  }
  return new TypeError(`OpenRouter said ${response.status}.`);
}

/** What the service said in its error reply, and the limit it named, when JSON at all. */
async function errorSaid(response) {
  try {
    const data = await response.json();
    if (data && data.error) {
      return {
        message: data.error.message ? String(data.error.message) : '',
        source: data.error.metadata && data.error.metadata.limit_source
          ? String(data.error.metadata.limit_source)
          : '',
      };
    }
  } catch (error) {
    // A reply that is not JSON tells us no more than the status did.
  }
  return { message: '', source: '' };
}

/**
 * The day's free requests are used up. A model's own daily cap (otherModel)
 * leaves the other free models worth asking, so it carries the busy mark.
 */
function dayLimitError(at, otherModel) {
  const error = new TypeError(freeDayMessage(at));
  error.day = true;
  if (otherModel) error.busy = true;
  return error;
}

/** The instant a free-model limit resets, in milliseconds, or 0 when not given. */
function resetTime(response) {
  const reset = Number(response.headers.get('x-ratelimit-reset'));
  if (!Number.isFinite(reset) || reset <= 0) return 0;
  return reset > 1e12 ? reset : reset * 1000;
}

/** When the day's free requests are used up, say when they come back. */
function freeDayMessage(at) {
  if (at > 0) {
    const when = new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    return `The free requests for today are used up. They reset at ${when}. Adding 10 credits on OpenRouter raises this to 1000 a day.`;
  }
  return 'The free requests for today are used up. They reset at midnight UTC. Adding 10 credits on OpenRouter raises this to 1000 a day.';
}
