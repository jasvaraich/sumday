/**
 * Node test for your names — no browser needed:
 *
 *     node --test tests/
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { nameKey, nameFromBook, rememberName, forgetName, cleanNames, mergeNames } from '../names.js';

test('a descriptor key is its plain words, with no numbers or payment prefixes', () => {
  assert.equal(nameKey('PH $28-00'), 'ph');
  assert.equal(nameKey('SQ *COFFEE 123'), 'coffee');
  assert.equal(nameKey('MEGA SANJHA PUNJAB GROCER #42'), 'mega sanjha punjab grocer');
  assert.equal(nameKey('  Café Olé  '), 'cafe ole');
  assert.equal(nameKey('28 00'), '');
});

test('a name you chose is used for the same shop, and nothing else', () => {
  let book = [];
  book = rememberName(book, 'PH $28-00', 'Pizza Hut');
  assert.equal(nameFromBook(book, 'PH #123'), 'Pizza Hut');
  assert.equal(nameFromBook(book, 'PH SADDLE RIDGE'), '');
  assert.equal(nameFromBook(book, 'Shell'), '');
});

test('a later choice for the same shop replaces the old one', () => {
  let book = rememberName([], 'PH $28-00', 'Pizza Hut');
  book = rememberName(book, 'PH #99', 'Pizza Hut Saddle Ridge');
  assert.equal(book.length, 1);
  assert.equal(nameFromBook(book, 'PH 12 00'), 'Pizza Hut Saddle Ridge');
  assert.equal(rememberName(book, 'PH #99', 'Pizza Hut Saddle Ridge'), book, 'same choice, same book');
});

test('a name can be forgotten, and forgetting an unknown one changes nothing', () => {
  const book = rememberName([], 'SQ *COFFEE 123', 'Coffee');
  assert.deepEqual(forgetName(book, 'SQ *COFFEE 456'), []);
  assert.equal(forgetName(book, 'Shell'), book);
});

test('a stored book keeps only the entries that make sense', () => {
  assert.deepEqual(cleanNames([
    { key: 'PH 28 00', name: ' Pizza Hut ', from: 'PH $28-00' },
    { key: 'ph', name: 'Another', from: 'PH #1' },
    { key: '  ', name: 'Empty key' },
    { key: 'x', name: '' },
    null,
  ]), [
    { key: 'ph', name: 'Pizza Hut', from: 'PH $28-00' },
  ]);
});

test('a backup adds only the names this phone does not know', () => {
  const current = rememberName([], 'PH $28-00', 'Pizza Hut');
  const incoming = [
    { key: 'ph', name: 'Their Pizza', from: 'PH #1' },
    { key: 'coffee', name: 'Coffee', from: 'SQ *COFFEE 123' },
  ];
  const merged = mergeNames(current, incoming);
  assert.deepEqual(merged.added.map((entry) => entry.name), ['Coffee']);
  assert.equal(merged.names.length, 2);
  assert.equal(nameFromBook(merged.names, 'PH 99'), 'Pizza Hut', 'this phone’s name is kept');
});
